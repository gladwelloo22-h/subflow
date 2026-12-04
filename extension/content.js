/*
 * SubFlow — content script（ISOLATED world）
 * 职责：解析字幕 → 批量预翻译 → 跟随视频时间轴渲染双语叠加层。
 */
(() => {
  if (window.__SUBFLOW_CONTENT__) return;
  window.__SUBFLOW_CONTENT__ = true;

  const DEFAULTS = {
    enabled: true,
    mode: 'bilingual', // bilingual | zh | en
    fontScale: 1,
    bottomOffset: 0.1,
    zhColor: '#ffffff',
    enColor: '#d7e0ea',
    bgOpacity: 0.55,
    // 字体与排版
    zhFont: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
    enFont: '"Segoe UI", "Helvetica Neue", Arial, sans-serif',
    zhSize: 1,
    enSize: 0.78,
    lineOrder: 'zh-top', // zh-top | en-top
    lineGap: 0.2,
    lineHeight: 1.32,
    textAlign: 'center', // center | left | right
    engine: 'ai',
    sourceLang: 'auto',
    targetLang: 'zh-CN',
    hideNative: true,
    smartMerge: true,
    showToast: true
  };

  const L = globalThis.SubFlowLangs;
  const IS_YT = /(^|\.)youtube\.com$/.test(location.hostname);
  const IS_BILI = /(^|\.)bilibili\.com$/.test(location.hostname);

  let settings = Object.assign({}, DEFAULTS);
  let video = null;
  let cues = [];
  let loadedKey = '';
  let sourceLabel = '';
  let currentCue = null;
  let ov = null;
  let rafId = 0;
  let loadToken = 0;
  let lastUrl = location.href;
  let toastEl = null;
  let toastTimer = 0;
  const stats = { total: 0, done: 0, failed: 0 };

  /* ============================ 设置 ============================ */

  chrome.storage.sync.get('settings', (v) => {
    settings = Object.assign({}, DEFAULTS, (v && v.settings) || {});
    applySettings();
  });

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'sync' && ch.settings) {
      const old = settings;
      settings = Object.assign({}, DEFAULTS, ch.settings.newValue || {});
      applySettings();
      if (['sourceLang', 'targetLang', 'engine'].some((k) => old[k] !== settings[k]) && cues.length) {
        cues.forEach((c) => { delete c.zh; delete c.failed; });
        loadedKey = '';
        maybeLoad();
      }
    }
  });

  function applySettings() {
    document.documentElement.classList.toggle('subflow-hide-native', !!settings.hideNative && !!settings.enabled);
    if (!settings.enabled) {
      hideOverlay();
    } else {
      applyOverlayStyle();
      renderCue(currentCue);
      layout();
    }
  }

  /* ============================ 字幕解析 ============================ */

  function decodeEntities(s) {
    const t = document.createElement('textarea');
    t.innerHTML = s;
    return t.value;
  }

  function cleanText(s) {
    let t = String(s || '');
    t = t.replace(/<[^>]*>/g, ''); // 去掉 <i> <b> <c.color> 之类
    t = decodeEntities(t);
    t = t.replace(/\s+/g, ' ').trim();
    return t;
  }

  function parseJson3(body) {
    const data = JSON.parse(body);
    const events = data.events || [];
    const out = [];
    for (const ev of events) {
      if (!ev.segs) continue;
      const text = cleanText(ev.segs.map((s) => s.utf8 || '').join(''));
      if (!text) continue;
      const start = (ev.tStartMs || 0) / 1000;
      const dur = (ev.dDurationMs || 0) / 1000;
      if (ev.aAppend && out.length) {
        const prev = out[out.length - 1];
        prev.en += ' ' + text;
        prev.end = Math.max(prev.end, start + dur);
        continue;
      }
      out.push({ start, end: start + Math.max(dur, 0.05), en: text });
    }
    return out;
  }

  function parseXml(body) {
    const doc = new DOMParser().parseFromString(body, 'text/xml');
    const nodes = doc.querySelectorAll('text, p');
    const out = [];
    nodes.forEach((n) => {
      let start;
      let dur;
      if (n.hasAttribute('start')) {
        start = parseFloat(n.getAttribute('start') || '0');
        dur = parseFloat(n.getAttribute('dur') || '0');
      } else {
        start = parseFloat(n.getAttribute('t') || '0') / 1000;
        dur = parseFloat(n.getAttribute('d') || '0') / 1000;
      }
      const text = cleanText(n.textContent);
      if (!text || !isFinite(start)) return;
      out.push({ start, end: start + Math.max(dur, 0.05), en: text });
    });
    return out;
  }

  const TIME_RE = /(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d{1,2}:)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;

  function toSec(h, m, s, ms) {
    return (h ? parseInt(h, 10) * 3600 : 0) + parseInt(m, 10) * 60 + parseInt(s, 10) + parseInt(ms, 10) / 1000;
  }

  function parseCueText(body) {
    const lines = String(body).replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const m = lines[i].match(TIME_RE);
      if (!m) {
        i++;
        continue;
      }
      const start = toSec(m[1], m[2], m[3], m[4]);
      const end = toSec(m[5], m[6], m[7], m[8]);
      const buf = [];
      i++;
      while (i < lines.length && lines[i].trim() !== '' && !TIME_RE.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      const text = cleanText(buf.join(' '));
      if (text) out.push({ start, end: Math.max(end, start + 0.05), en: text });
    }
    return out;
  }

  function parseSubtitle(body) {
    const s = String(body || '').trim();
    if (!s) return [];
    if (s[0] === '{') {
      try {
        return parseJson3(s);
      } catch (e) {
        /* 落到下面继续猜 */
      }
    }
    if (s[0] === '<' || s.indexOf('<?xml') === 0) {
      const r = parseXml(s);
      if (r.length) return r;
    }
    return parseCueText(s);
  }

  /** ASR 滚动字幕去重：后一条以前一条文本开头且紧邻时，视为同句滚动 */
  function dedupeRolling(list) {
    const out = [];
    for (const c of list) {
      const prev = out[out.length - 1];
      if (prev && c.start - prev.end < 0.2 && c.en.indexOf(prev.en) === 0) {
        prev.en = c.en;
        prev.end = c.end;
        continue;
      }
      out.push(Object.assign({}, c));
    }
    return out;
  }

  /** 智能合并：把碎片拼成完整句子再翻译，否则逐词翻译质量很差 */
  function smartMerge(list) {
    const out = [];
    let cur = null;
    for (const c of list) {
      if (!cur) {
        cur = Object.assign({}, c);
        continue;
      }
      const gap = c.start - cur.end;
      const len = cur.en.length + 1 + c.en.length;
      if (gap > 0.35 || len > 84 || /[.?!]["']?$/.test(cur.en)) {
        out.push(cur);
        cur = Object.assign({}, c);
      } else {
        cur.en += ' ' + c.en;
        cur.end = c.end;
      }
    }
    if (cur) out.push(cur);
    return out;
  }

  /* ============================ 翻译 ============================ */

  function requestTranslate(texts) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'translate',
            texts,
            sl: effectiveSourceLang(),
            tl: settings.targetLang,
            engine: settings.engine
          },
          (resp) => {
            if (chrome.runtime.lastError || !resp || resp.error || !Array.isArray(resp.results)) {
              resolve(null);
            } else {
              resolve(resp.results);
            }
          }
        );
      } catch (e) {
        resolve(null);
      }
    });
  }

  async function translateAll(token) {
    const list = cues.filter((c) => c.en && !c.zh && !c.failed);
    stats.total = list.length;
    stats.done = 0;
    stats.failed = 0;
    if (!list.length) {
      updateToast();
      return;
    }

    const BATCH = 24;
    const MAXCHARS = 1800;
    const groups = [];
    let g = [];
    let chars = 0;
    for (const c of list) {
      if (g.length >= BATCH || chars + c.en.length > MAXCHARS) {
        if (g.length) groups.push(g);
        g = [];
        chars = 0;
      }
      g.push(c);
      chars += c.en.length;
    }
    if (g.length) groups.push(g);

    let idx = 0;
    const worker = async () => {
      while (idx < groups.length) {
        const grp = groups[idx++];
        if (token !== loadToken) return;
        const res = await requestTranslate(grp.map((c) => c.en));
        if (token !== loadToken) return;
        if (!res) {
          grp.forEach((c) => (c.failed = true));
          stats.failed += grp.length;
        } else {
          grp.forEach((c, i) => {
            c.zh = res[i] || '';
            if (!c.zh) c.failed = true;
          });
        }
        stats.done += grp.length;
        if (currentCue && grp.indexOf(currentCue) !== -1) renderCue(currentCue);
        updateToast();
      }
    };
    await Promise.all([worker(), worker()]);
    if (token === loadToken) updateToast(true);
  }

  /* ============================ 载入字幕 ============================ */

  let detectedSourceLang = '';

  function effectiveSourceLang() {
    return L.normalizeLang(settings.sourceLang) || detectedSourceLang || 'auto';
  }

  function loadCues(raw, meta) {
    const token = ++loadToken;
    let list = raw.slice().sort((a, b) => a.start - b.start);
    if (meta.asr) list = dedupeRolling(list);
    if (meta.asr && settings.smartMerge) list = smartMerge(list);

    cues = list;
    sourceLabel = meta.label || '';
    stats.total = 0;
    stats.done = 0;
    stats.failed = 0;
    currentCue = null;

    detectedSourceLang = L.normalizeLang(meta.lang) || L.detectLang(cues.slice(0, 30).map((c) => c.en).join(' '));
    // 源语言已经是目标语言时，直接原样显示，不翻译
    const noNeed = L.sameLang(effectiveSourceLang(), settings.targetLang);
    if (noNeed) {
      // 只显示一行，使用译文字体，避免原文与译文重复
      cues.forEach((c) => {
        c.zh = c.en;
        c.en = '';
      });
      stats.total = cues.length;
      stats.done = cues.length;
      updateToast(true);
      return;
    }

    toast(`SubFlow · 已载入 ${cues.length} 条字幕，翻译中…`);
    translateAll(token);
  }

  function videoKey() {
    if (IS_YT) {
      const m = location.search.match(/[?&]v=([^&]+)/);
      if (m) return 'yt:' + m[1];
    }
    if (IS_BILI) {
      const m = location.pathname.match(/\/video\/(BV[\w]+)/i);
      if (m) {
        const p = new URLSearchParams(location.search).get('p') || '1';
        return 'bili:' + m[1] + ':p' + p;
      }
    }
    if (!video) return '';
    return 'src:' + (video.currentSrc || video.src || location.pathname);
  }

  function requestYouTubeCaptions() {
    try {
      window.postMessage({
        __subflow: true, dir: 'content', type: 'requestCaptions',
        sourceLang: settings.sourceLang, targetLang: settings.targetLang
      }, '*');
    } catch (e) {
      /* 忽略 */
    }
  }

  function requestBilibiliCaptions() {
    const m = location.pathname.match(/\/video\/(BV[\w]+)/i);
    if (!m) {
      toast('SubFlow · 未识别到 B站视频编号');
      return;
    }
    const p = parseInt(new URLSearchParams(location.search).get('p') || '1', 10);
    chrome.runtime.sendMessage({ type: 'bilibiliCaptions', bvid: m[1], p, sourceLang: settings.sourceLang, targetLang: settings.targetLang }, (resp) => {
      if (chrome.runtime.lastError || !resp || !resp.ok || !resp.result) {
        const reason = resp && resp.error ? resp.error : '请求失败';
        toast('SubFlow · ' + reason);
        return;
      }
      const r = resp.result;
      loadCues(r.cues, { lang: r.lang, label: r.label, asr: r.asr });
    });
  }

  /** 通用兜底：从 <video> 的 textTracks 里读已挂载的字幕 */
  function tryTextTracks() {
    if (!video || !video.textTracks) return false;
    const tracks = Array.from(video.textTracks).filter(
      (t) => (t.kind === 'subtitles' || t.kind === 'captions') && t.cues && t.cues.length
    );
    if (!tracks.length) return false;
    const track = L.pickTrack(tracks, settings.sourceLang, settings.targetLang);
    const raw = [];
    for (const c of track.cues) {
      const text = cleanText(c.text);
      if (text) raw.push({ start: c.startTime, end: c.endTime, en: text });
    }
    if (!raw.length) return false;
    loadCues(raw, { lang: track.language || '', label: track.label || track.language || 'textTrack', asr: false });
    return true;
  }

  function maybeLoad() {
    if (!video || !settings.enabled) return;
    const key = videoKey();
    if (!key || key === loadedKey) return;
    loadedKey = key;

    if (IS_YT) {
      requestYouTubeCaptions();
      return;
    }
    if (IS_BILI) {
      requestBilibiliCaptions();
      return;
    }
    // 其他站点：先看有没有现成 textTrack，稍后再试一次（有些站点是异步挂载的）
    if (!tryTextTracks()) {
      setTimeout(() => {
        if (loadedKey === key && !cues.length) {
          if (!tryTextTracks()) toast('SubFlow · 未找到字幕轨，可在插件面板手动载入字幕文件');
        }
      }, 1200);
    }
  }

  /* ============================ 叠加层 ============================ */

  const SHADOW_CSS = `
    :host { all: initial; }
    .box {
      position: fixed;
      transform: translate(-50%, -100%);
      width: max-content;
      max-width: 86vw;
      display: none;
      flex-direction: column;
      align-items: center;
      text-align: center;
      pointer-events: none;
      user-select: none;
      z-index: 2147483647;
      font-family: "PingFang SC","Microsoft YaHei","Noto Sans CJK SC","Helvetica Neue",Arial,sans-serif;
      line-height: 1.32;
    }
    .line {
      display: block;
      width: fit-content;
      max-width: 100%;
      padding: .16em .55em;
      border-radius: .22em;
      background: rgba(0,0,0,var(--bg,.55));
      text-shadow: 0 1px 2px rgba(0,0,0,.9);
      word-break: break-word;
      white-space: pre-wrap;
    }
    .zh {
      order: var(--zh-order, 0);
      font-size: var(--zh-size, 1em);
      font-weight: 600;
      color: var(--zh, #fff);
    }
    .en {
      order: var(--en-order, 1);
      font-size: var(--en-size, .78em);
      color: var(--en, #d7e0ea);
    }
  `;

  const PAGE_CSS = `
    html.subflow-hide-native .ytp-caption-window-container,
    html.subflow-hide-native .caption-window,
    html.subflow-hide-native .ytp-caption-segment { opacity: 0 !important; visibility: hidden !important; }
  `;

  function ensureOverlay() {
    if (ov) return ov;
    if (!document.getElementById('subflow-page-style')) {
      const st = document.createElement('style');
      st.id = 'subflow-page-style';
      st.textContent = PAGE_CSS;
      (document.head || document.documentElement).appendChild(st);
    }
    const host = document.createElement('div');
    host.id = 'subflow-host';
    host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = SHADOW_CSS;
    const box = document.createElement('div');
    box.className = 'box';
    const zh = document.createElement('div');
    zh.className = 'line zh';
    const en = document.createElement('div');
    en.className = 'line en';
    box.append(zh, en);
    root.append(style, box);
    document.body.appendChild(host);
    ov = { host, box, zh, en };
    document.addEventListener('fullscreenchange', reparent);
    return ov;
  }

  function reparent() {
    if (!ov) return;
    const fs = document.fullscreenElement;
    const target = fs && video && fs.contains(video) ? fs : document.body;
    if (ov.host.parentNode !== target) target.appendChild(ov.host);
  }

  function hideOverlay() {
    if (ov) ov.box.style.display = 'none';
  }

  function safeFont(value, fallback) {
    const s = String(value || '').trim().replace(/[{};<>]/g, '');
    return s || fallback;
  }

  function applyOverlayStyle() {
    if (!ov) return;
    const zhTop = settings.lineOrder !== 'en-top';
    ov.box.style.setProperty('--zh-order', zhTop ? '0' : '1');
    ov.box.style.setProperty('--en-order', zhTop ? '1' : '0');
    ov.box.style.setProperty('--zh-size', Number(settings.zhSize) + 'em');
    ov.box.style.setProperty('--en-size', Number(settings.enSize) + 'em');
    ov.box.style.setProperty('--bg', String(settings.bgOpacity));
    ov.box.style.setProperty('--zh', settings.zhColor);
    ov.box.style.setProperty('--en', settings.enColor);
    ov.box.style.gap = Number(settings.lineGap) + 'em';
    ov.box.style.lineHeight = String(settings.lineHeight);
    ov.box.style.textAlign = settings.textAlign === 'left' ? 'left' : settings.textAlign === 'right' ? 'right' : 'center';
    ov.box.style.alignItems =
      settings.textAlign === 'left' ? 'flex-start' : settings.textAlign === 'right' ? 'flex-end' : 'center';
    const targetIsZh = L.normalizeLang(settings.targetLang).indexOf('zh') === 0;
    ov.zh.style.fontFamily = safeFont(targetIsZh ? settings.zhFont : settings.enFont, DEFAULTS.enFont);
    ov.en.style.fontFamily = safeFont(settings.enFont, DEFAULTS.enFont);
  }

  function renderCue(cue) {
    if (!ov || !settings.enabled || !cue) {
      hideOverlay();
      return;
    }
    const showZh = settings.mode !== 'en' && !!cue.zh;
    const showEn = settings.mode !== 'zh' && !!cue.en;
    if (!showZh && !showEn) {
      hideOverlay();
      return;
    }
    ov.zh.textContent = showZh ? cue.zh : '';
    ov.en.textContent = showEn ? cue.en : '';
    ov.zh.style.display = showZh ? '' : 'none';
    ov.en.style.display = showEn ? '' : 'none';
    applyOverlayStyle();
    ov.box.style.display = 'flex';
  }

  function layout() {
    if (!video || !ov) return;
    const r = video.getBoundingClientRect();
    if (r.width < 60 || r.height < 60) {
      hideOverlay();
      return;
    }
    const fs = Math.min(Math.max(r.height * 0.052 * settings.fontScale, 13), 64);
    ov.box.style.fontSize = fs + 'px';
    ov.box.style.left = r.left + r.width / 2 + 'px';
    ov.box.style.top = r.bottom - r.height * settings.bottomOffset + 'px';
    ov.box.style.maxWidth = Math.max(r.width * 0.86, 160) + 'px';
  }

  function findCue(t) {
    let lo = 0;
    let hi = cues.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= t) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (idx < 0) return null;
    for (let i = idx; i >= Math.max(0, idx - 4); i--) {
      const c = cues[i];
      if (c.start <= t && t < c.end) return c;
    }
    return null;
  }

  /* ============================ 状态提示 ============================ */

  function toast(msg, ms) {
    if (!settings.showToast) return;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.style.cssText =
        'position:fixed;left:16px;bottom:16px;z-index:2147483647;max-width:340px;padding:8px 12px;' +
        'background:rgba(18,20,24,.92);color:#e8ecf1;font:13px/1.5 "PingFang SC","Microsoft YaHei",sans-serif;' +
        'border:1px solid rgba(255,255,255,.12);border-radius:8px;pointer-events:none;opacity:0;transition:opacity .25s;';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.style.opacity = '0';
    }, ms || 2600);
  }

  function updateToast(final) {
    if (!settings.showToast) return;
    if (!final && stats.total && stats.done < stats.total) {
      const pct = Math.round((stats.done / stats.total) * 100);
      toast(`SubFlow · 翻译中 ${pct}%（${stats.done}/${stats.total}）`, 1500);
      return;
    }
    if (stats.failed) {
      toast(`SubFlow · 完成，${stats.failed} 条翻译失败（网络或接口限流）`);
    } else if (stats.total) {
      toast('SubFlow · 翻译完成，已缓存');
    }
  }

  /* ============================ 主循环 ============================ */

  function findVideo() {
    const list = Array.from(document.querySelectorAll('video'));
    let best = null;
    let bestArea = 0;
    for (const v of list) {
      const r = v.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) {
        bestArea = area;
        best = v;
      }
    }
    return best;
  }

  function tick() {
    rafId = requestAnimationFrame(tick);
    const v = findVideo();
    if (v !== video) {
      video = v;
      currentCue = null;
      if (ov) reparent();
    }
    if (!video) {
      hideOverlay();
      return;
    }
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      cues = [];
      currentCue = null;
    }
    maybeLoad();
    const cue = findCue(video.currentTime);
    if (cue !== currentCue) {
      currentCue = cue;
      renderCue(cue);
    }
    if (currentCue) layout();
  }

  /* ============================ 消息 ============================ */

  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || !d.__subflow || d.dir !== 'page') return;

    if (d.type === 'captions') {
      // 被动通道只在还没有字幕时采纳，避免覆盖主动抓到的结果
      if (d.passive && cues.length) return;
      const raw = parseSubtitle(d.body);
      if (!raw.length) return;
      loadCues(raw, { lang: d.lang || '', label: d.label || d.lang || '', asr: !!d.asr });
    } else if (d.type === 'captionsNone') {
      if (d.reason === 'no-track' && !cues.length) {
        toast('SubFlow · 这个视频没有可用的英文字幕轨');
      } else if (d.reason === 'fetch-failed' && !cues.length) {
        toast('SubFlow · 字幕抓取失败，打开播放器 CC 按钮可触发重试');
      }
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;

    if (msg.type === 'status') {
      sendResponse({
        enabled: settings.enabled,
        mode: settings.mode,
        hasVideo: !!video,
        cues: cues.length,
        total: stats.total,
        done: stats.done,
        failed: stats.failed,
        source: sourceLabel,
        sourceLang: effectiveSourceLang(),
        targetLang: settings.targetLang,
        sourceLangName: L.label(effectiveSourceLang()),
        targetLangName: L.label(settings.targetLang),
        host: location.hostname
      });
      return false;
    }

    if (msg.type === 'command') {
      if (msg.cmd === 'toggle-subtitles') {
        settings.enabled = !settings.enabled;
        chrome.storage.sync.set({ settings });
        applySettings();
        toast(settings.enabled ? 'SubFlow · 字幕已开启' : 'SubFlow · 字幕已隐藏');
      } else if (msg.cmd === 'cycle-mode') {
        const order = ['bilingual', 'zh', 'en'];
        settings.mode = order[(order.indexOf(settings.mode) + 1) % order.length];
        chrome.storage.sync.set({ settings });
        const names = {
          bilingual: '原文 + 译文',
          zh: '仅译文',
          en: '仅原文'
        };
        toast('SubFlow · ' + names[settings.mode]);
      }
      sendResponse({ ok: true, settings });
      return false;
    }

    if (msg.type === 'loadSubtitle') {
      const raw = parseSubtitle(msg.text);
      if (!raw.length) {
        sendResponse({ ok: false, error: '无法解析该字幕文件' });
        return false;
      }
      loadedKey = videoKey() || 'manual';
      loadCues(raw, { lang: '', label: msg.name || '手动载入', asr: false });
      sendResponse({ ok: true, count: raw.length });
      return false;
    }

    return false;
  });

  /* ============================ 启动 ============================ */

  ensureOverlay();
  tick();

  if (IS_YT) {
    // YouTube 是 SPA，切视频不刷新页面
    window.addEventListener('yt-navigate-finish', () => {
      cues = [];
      currentCue = null;
      loadedKey = '';
      setTimeout(maybeLoad, 400);
    });
  }
})();
