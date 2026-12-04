/*
 * SubFlow — background service worker
 * 职责：翻译请求调度、本地缓存、快捷键转发。
 * 翻译在后台做，内容脚本只管渲染，所以播放时不会卡。
 */

importScripts('languages.js');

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

/* ------------------------------ AI 翻译（OpenAI 兼容） ------------------------------ */

const AI_DEFAULTS = {
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-flash'
};

const LANG_NAMES = {
  en: 'English', 'zh-CN': 'Simplified Chinese', 'zh-TW': 'Traditional Chinese',
  ja: 'Japanese', ko: 'Korean', fr: 'French', de: 'German', es: 'Spanish',
  ru: 'Russian', pt: 'Portuguese', it: 'Italian', ar: 'Arabic', hi: 'Hindi',
  th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', auto: 'the detected source language'
};

async function getAiConfig() {
  const raw = await chrome.storage.local.get('subflow_ai');
  return Object.assign({}, AI_DEFAULTS, raw.subflow_ai || {});
}

function aiEndpoint(baseUrl) {
  let base = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!base) base = AI_DEFAULTS.baseUrl;
  if (/\/chat\/completions$/i.test(base)) return base;
  return base + '/chat/completions';
}

class AiFormatError extends Error {}
class AiHttpError extends Error {
  constructor(status, body, retryAfter) {
    super('AI http ' + status + (body ? ' ' + body.slice(0, 180) : ''));
    this.name = 'AiHttpError';
    this.status = status;
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

const AI_RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const AI_MAX_ATTEMPTS = 4;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function friendlyAiError(e) {
  if (!(e instanceof AiHttpError)) return e.message || String(e);
  if (e.status === 402) return 'AI 账户余额不足，请到服务商平台充值后重试（API Key 本身有效）';
  if (e.status === 401 || e.status === 403) return 'AI 鉴权失败，请检查 API Key、权限和项目设置';
  if (e.status === 429) return 'AI 请求过于频繁，已自动重试仍被限流，请稍后再试';
  if (e.status === 503) return 'AI 模型当前繁忙，已自动重试仍失败，请稍后再试或切换到其他可用模型';
  if (e.status >= 500) return 'AI 服务暂时不可用（HTTP ' + e.status + '），已自动重试，请稍后再试';
  return 'AI 请求失败（HTTP ' + e.status + '），请检查 Base URL、模型名和账号配置';
}

function parseAiArray(content) {
  let s = String(content || '').trim();
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/,'').trim();
  try {
    const data = JSON.parse(s);
    if (Array.isArray(data) && data.every((x) => typeof x === 'string')) return data;
  } catch (e) {
    /* 尝试截取数组 */
  }
  const a = s.indexOf('[');
  const b = s.lastIndexOf(']');
  if (a !== -1 && b > a) {
    try {
      const data = JSON.parse(s.slice(a, b + 1));
      if (Array.isArray(data) && data.every((x) => typeof x === 'string')) return data;
    } catch (e) {
      /* 忽略 */
    }
  }
  throw new AiFormatError('AI 返回格式不是字符串数组');
}

async function aiRequest(texts, sl, tl, cfg) {
  if (!cfg.apiKey) throw new Error('请先在设置页填写 AI API Key');
  const src = LANG_NAMES[sl] || sl;
  const dst = LANG_NAMES[tl] || tl;
  const system =
    'You are a professional subtitle translator. Translate each line from ' + src + ' to ' + dst + '. ' +
    'Return ONLY a valid JSON array of strings, with the same length and order as the input. ' +
    'Use natural, concise subtitle wording. Do not explain, do not add line breaks.';
  const requestBody = JSON.stringify({
    model: cfg.model,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: JSON.stringify(texts) }
    ],
    temperature: 0.2,
    stream: false
  });

  let lastError = null;
  for (let attempt = 1; attempt <= AI_MAX_ATTEMPTS; attempt++) {
    let res;
    try {
      res = await fetch(aiEndpoint(cfg.baseUrl), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + cfg.apiKey
        },
        body: requestBody
      });
    } catch (e) {
      lastError = e;
      if (attempt < AI_MAX_ATTEMPTS) {
        await sleep(600 * attempt);
        continue;
      }
      throw new Error('AI 网络连接失败，请检查网络、代理和 Base URL 后重试');
    }

    if (res.ok) {
      const data = await res.json().catch(() => {
        throw new AiFormatError('AI 返回的不是有效 JSON');
      });
      const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!content) throw new Error('AI 返回内容为空');
      const arr = parseAiArray(content);
      if (arr.length !== texts.length) throw new AiFormatError('AI 返回条数不匹配');
      return arr;
    }

    const body = await res.text().catch(() => '');
    const retryAfter = Number(res.headers && res.headers.get && res.headers.get('retry-after')) || 0;
    lastError = new AiHttpError(res.status, body, retryAfter);
    if (!AI_RETRY_STATUSES.has(res.status) || attempt === AI_MAX_ATTEMPTS) {
      throw new Error(friendlyAiError(lastError));
    }
    const delay = Math.min(Math.max(retryAfter * 1000, 600 * attempt), 5000);
    await sleep(delay);
  }
  throw new Error(friendlyAiError(lastError));
}

async function aiTranslate(texts, sl, tl) {
  const cfg = await getAiConfig();
  try {
    return await aiRequest(texts, sl, tl, cfg);
  } catch (e) {
    // 只在“返回格式不对”时逐条重试；网络/鉴权错误直接抛出，避免重复计费
    if (!(e instanceof AiFormatError) || texts.length === 1) throw e;
    const out = [];
    for (const t of texts) out.push((await aiRequest([t], sl, tl, cfg))[0]);
    return out;
  }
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
  mymemory: mymemoryTranslate,
  ai: aiTranslate
};

async function runEngine(engine, texts, sl, tl) {
  // 用户选择 AI 时只走 AI，避免把字幕内容意外发送给第三方免费引擎
  if (engine === 'ai') return aiTranslate(texts, sl, tl);
  // 免费引擎之间自动降级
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
  let tag = engine === 'mymemory' ? 'm' : 'g';
  if (engine === 'ai') {
    const cfg = await getAiConfig();
    tag = 'a:' + cfg.model + ':' + cfg.baseUrl;
  }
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

/* ------------------------------ B站字幕 ------------------------------ */

async function biliJson(url) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('B站 http ' + res.status);
  return res.json();
}

async function bilibiliCaptions(bvid, pageNumber, sourceLang, targetLang) {
  const viewUrl = new URL('https://api.bilibili.com/x/web-interface/view');
  viewUrl.searchParams.set('bvid', bvid);
  const view = await biliJson(viewUrl.toString());
  if (view.code !== 0 || !view.data) throw new Error('B站视频信息获取失败');
  const pages = Array.isArray(view.data.pages) ? view.data.pages : [];
  const page = pages.find((p) => Number(p.page) === Number(pageNumber)) || pages[0];
  const cid = page && page.cid;
  if (!cid) throw new Error('B站 cid 获取失败');

  const playerUrl = new URL('https://api.bilibili.com/x/player/v2');
  playerUrl.searchParams.set('bvid', bvid);
  playerUrl.searchParams.set('aid', view.data.aid);
  playerUrl.searchParams.set('cid', cid);
  const player = await biliJson(playerUrl.toString());
  if (player.code !== 0) throw new Error('B站播放器信息获取失败');
  const tracks = (player.data && player.data.subtitle && player.data.subtitle.subtitles) || [];
  if (!tracks.length) throw new Error('B站未返回字幕，请先登录 B站账号');

  const track = globalThis.SubFlowLangs.pickTrack(tracks, sourceLang, targetLang);
  if (!track || !track.subtitle_url) throw new Error('B站字幕地址为空');
  const subUrl = track.subtitle_url.indexOf('//') === 0 ? 'https:' + track.subtitle_url : track.subtitle_url;
  const sub = await biliJson(subUrl);
  const cues = (sub.body || [])
    .map((x) => ({
      start: Number(x.from) || 0,
      end: Number(x.to) || 0,
      en: String(x.content || '')
    }))
    .filter((c) => c.en);
  if (!cues.length) throw new Error('B站字幕内容为空');
  return {
    cues,
    lang: track.lan || '',
    label: track.lan_doc || track.lan || 'B站字幕',
    asr: /^ai-/i.test(track.lan || '')
  };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'translate') {
    translateBatch(msg.texts || [], msg.sl || 'en', msg.tl || 'zh-CN', msg.engine || 'google')
      .then((results) => sendResponse({ results }))
      .catch((e) => sendResponse({ error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'testAi') {
    aiTranslate(['Hello, this is a connection test.'], 'en', 'zh-CN')
      .then((results) => sendResponse({ ok: true, result: results[0] }))
      .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
    return true;
  }

  if (msg.type === 'bilibiliCaptions') {
    bilibiliCaptions(msg.bvid, msg.p || 1, msg.sourceLang, msg.targetLang)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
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
