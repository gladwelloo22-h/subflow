/*
 * SubFlow — background service worker
 * 职责：翻译请求调度、本地缓存、快捷键转发。
 * 翻译在后台做，内容脚本只管渲染，所以播放时不会卡。
 */

const CACHE_KEY = 'subflow_tc_v1';
const CACHE_MAX = 6000;

const mem = { map: null, dirty: false, timer: null };

/* ------------------------------ 缓存 ------------------------------ */

async function getCache() {
  if (mem.map) return mem.map;
  const raw = await chrome.storage.local.get(CACHE_KEY);
  mem.map = new Map(Object.entries(raw[CACHE_KEY] || {}));
  return mem.map;
}

function flushSoon() {
  mem.dirty = true;
  if (mem.timer) return;
  mem.timer = setTimeout(flushNow, 1500);
}

async function flushNow() {
  if (mem.timer) {
    clearTimeout(mem.timer);
    mem.timer = null;
  }
  if (!mem.dirty || !mem.map) return;
  mem.dirty = false;
  const map = mem.map;
  if (map.size > CACHE_MAX) {
    // Map 保持插入顺序，删掉最早写入的一批
    const drop = Array.from(map.keys()).slice(0, map.size - CACHE_MAX);
    drop.forEach((k) => map.delete(k));
  }
  try {
    await chrome.storage.local.set({ [CACHE_KEY]: Object.fromEntries(map) });
  } catch (e) {
    console.warn('[SubFlow] 缓存写入失败', e);
  }
}

chrome.runtime.onSuspend.addListener(() => {
  flushNow();
});

/* ------------------------------ 翻译引擎 ------------------------------ */

function decodeEntities(s) {
  return String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** Google 批量接口（translate_a/t） */
async function googleBatch(texts, sl, tl) {
  const u = new URL('https://translate.googleapis.com/translate_a/t');
  u.searchParams.set('client', 'gtx');
  u.searchParams.set('sl', sl);
  u.searchParams.set('tl', tl);
  texts.forEach((t) => u.searchParams.append('q', t));
  const res = await fetch(u.toString());
  if (!res.ok) throw new Error('google http ' + res.status);
  const data = await res.json();

  if (typeof data === 'string') {
    if (texts.length !== 1) throw new Error('google shape mismatch');
    return [data];
  }
  if (Array.isArray(data) && data.length === texts.length) {
    return data.map((x) => (Array.isArray(x) ? String(x[0]) : String(x)));
  }
  throw new Error('google unexpected shape');
}

/** Google 单条接口（translate_a/single），结构最稳定，作为批量的兜底 */
async function googleSingle(text, sl, tl) {
  const u = new URL('https://translate.googleapis.com/translate_a/single');
  u.searchParams.set('client', 'gtx');
  u.searchParams.set('sl', sl);
  u.searchParams.set('tl', tl);
  u.searchParams.set('dt', 't');
  u.searchParams.set('q', text);
  const res = await fetch(u.toString());
  if (!res.ok) throw new Error('google http ' + res.status);
  const data = await res.json();
  return (data[0] || []).map((seg) => seg[0]).join('');
}

async function googleTranslate(texts, sl, tl) {
  try {
    return await googleBatch(texts, sl, tl);
  } catch (e) {
    // 批量接口返回结构不符合预期时，逐条重试（并发 4）
    const out = new Array(texts.length);
    let i = 0;
    const worker = async () => {
      while (i < texts.length) {
        const idx = i++;
        out[idx] = await googleSingle(texts[idx], sl, tl);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    return out;
  }
}

/** MyMemory：免费、无需 Key，但有每日额度，只做兜底 */
async function mymemoryTranslate(texts, sl, tl) {
  const out = [];
  for (const t of texts) {
    const u = new URL('https://api.mymemory.translated.net/get');
    u.searchParams.set('q', t.slice(0, 480));
    u.searchParams.set('langpair', `${sl}|${tl}`);
    const res = await fetch(u.toString());
    if (!res.ok) throw new Error('mymemory http ' + res.status);
    const j = await res.json();
    const r = j && j.responseData && j.responseData.translatedText;
    if (!r) throw new Error('mymemory empty');
    out.push(decodeEntities(r));
  }
  return out;
}

const ENGINES = {
  google: googleTranslate,
  mymemory: mymemoryTranslate
};

async function runEngine(engine, texts, sl, tl) {
  // 首选引擎失败时自动降级到另一个
  const order = engine === 'mymemory' ? ['mymemory', 'google'] : ['google', 'mymemory'];
  let lastErr = null;
  for (const name of order) {
    try {
      return await ENGINES[name](texts, sl, tl);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('translate failed');
}

/* ------------------------------ 消息接口 ------------------------------ */

async function translateBatch(texts, sl, tl, engine) {
  const cache = await getCache();
  const tag = engine === 'mymemory' ? 'm' : 'g';
  const keyOf = (t) => `${sl}|${tl}|${tag}|${t}`;

  const out = new Array(texts.length);
  const todo = [];
  const todoIdx = [];
  texts.forEach((t, i) => {
    const k = keyOf(t);
    if (cache.has(k)) {
      out[i] = cache.get(k);
    } else {
      todo.push(t);
      todoIdx.push(i);
    }
  });

  if (todo.length) {
    const res = await runEngine(engine, todo, sl, tl);
    res.forEach((r, j) => {
      const val = String(r || '').trim();
      out[todoIdx[j]] = val;
      cache.set(keyOf(todo[j]), val);
    });
    flushSoon();
  }
  return out;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'translate') {
    translateBatch(msg.texts || [], msg.sl || 'en', msg.tl || 'zh-CN', msg.engine || 'google')
      .then((results) => sendResponse({ results }))
      .catch((e) => sendResponse({ error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'cacheStats') {
    getCache()
      .then((m) => sendResponse({ size: m.size, max: CACHE_MAX }))
      .catch(() => sendResponse({ size: 0, max: CACHE_MAX }));
    return true;
  }

  if (msg.type === 'clearCache') {
    mem.map = new Map();
    mem.dirty = false;
    chrome.storage.local.remove(CACHE_KEY).then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});

/* ------------------------------ 快捷键 ------------------------------ */

chrome.commands.onCommand.addListener(async (cmd) => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id == null) return;
    chrome.tabs.sendMessage(tab.id, { type: 'command', cmd }).catch(() => {});
  } catch (e) {
    /* 忽略 */
  }
});
