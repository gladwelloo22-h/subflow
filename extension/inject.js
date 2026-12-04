/*
 * SubFlow — 页面上下文脚本（MAIN world，仅 YouTube）
 * 职责：拿到 YouTube 播放器里的字幕轨清单并抓取字幕原文。
 *
 * 两条通道：
 *   1) 主动：读 player response 的 captionTracks，自己发请求取字幕（首选）
 *   2) 被动：hook fetch / XHR，拦截播放器自己请求的 timedtext 响应（兜底）
 */
(() => {
  if (window.__SUBFLOW_INJECT__) return;
  window.__SUBFLOW_INJECT__ = true;

  const origFetch = window.fetch.bind(window);

  const send = (type, payload) => {
    try {
      window.postMessage(Object.assign({ __subflow: true, dir: 'page', type }, payload || {}), '*');
    } catch (e) {
      /* 忽略 */
    }
  };

  const isTimedText = (u) => typeof u === 'string' && u.indexOf('/api/timedtext') !== -1;

  /* ---------------- 被动通道：拦截网络请求 ---------------- */

  window.fetch = function (...args) {
    const p = origFetch(...args);
    try {
      const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
      if (isTimedText(url)) {
        p.then((res) => {
          res
            .clone()
            .text()
            .then((body) => {
              if (body && body.length > 20) {
                send('captions', { body, url, passive: true, lang: langFromUrl(url) });
              }
            })
            .catch(() => {});
        }).catch(() => {});
      }
    } catch (e) {
      /* 忽略 */
    }
    return p;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__subflowUrl = typeof url === 'string' ? url : '';
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    if (isTimedText(this.__subflowUrl)) {
      this.addEventListener('load', () => {
        try {
          const body = this.responseText;
          if (body && body.length > 20) {
            send('captions', {
              body,
              url: this.__subflowUrl,
              passive: true,
              lang: langFromUrl(this.__subflowUrl)
            });
          }
        } catch (e) {
          /* 忽略 */
        }
      });
    }
    return origSend.apply(this, args);
  };

  function langFromUrl(url) {
    try {
      return new URL(url, location.origin).searchParams.get('lang') || '';
    } catch (e) {
      return '';
    }
  }

  /* ---------------- 主动通道：读取字幕轨清单 ---------------- */

  function getPlayerResponse() {
    const mp = document.getElementById('movie_player');
    if (mp && typeof mp.getPlayerResponse === 'function') {
      try {
        const r = mp.getPlayerResponse();
        if (r) return r;
      } catch (e) {
        /* 忽略 */
      }
    }
    if (window.ytInitialPlayerResponse) return window.ytInitialPlayerResponse;
    return null;
  }

  function getTracks() {
    const pr = getPlayerResponse();
    const list =
      pr &&
      pr.captions &&
      pr.captions.playerCaptionsTracklistRenderer &&
      pr.captions.playerCaptionsTracklistRenderer.captionTracks;
    return Array.isArray(list) ? list : [];
  }

  function pickTrack(tracks) {
    const en = tracks.filter((t) => /^en/i.test(t.languageCode || ''));
    const pool = en.length ? en : tracks;
    // 人工字幕优先于自动生成（ASR）
    const manual = pool.filter((t) => t.kind !== 'asr');
    return manual[0] || pool[0] || null;
  }

  function withParam(base, k, v) {
    try {
      const u = new URL(base, location.origin);
      u.searchParams.set(k, v);
      return u.toString();
    } catch (e) {
      return base;
    }
  }

  async function fetchTrack(track) {
    // 依次尝试 json3 → srv3 → 原始 URL
    const tries = [withParam(track.baseUrl, 'fmt', 'json3'), withParam(track.baseUrl, 'fmt', 'srv3'), track.baseUrl];
    for (const u of tries) {
      try {
        const r = await origFetch(u, { credentials: 'same-origin' });
        if (!r.ok) continue;
        const t = await r.text();
        if (t && t.length > 20) return t;
      } catch (e) {
        /* 试下一个 */
      }
    }
    return null;
  }

  async function provideCaptions() {
    const tracks = getTracks();
    if (!tracks.length) {
      send('captionsNone', { reason: 'no-track' });
      return;
    }
    const pick = pickTrack(tracks);
    if (!pick || !pick.baseUrl) {
      send('captionsNone', { reason: 'no-baseurl' });
      return;
    }
    const body = await fetchTrack(pick);
    if (!body) {
      send('captionsNone', { reason: 'fetch-failed' });
      return;
    }
    const name = pick.name && (pick.name.simpleText || (pick.name.runs || []).map((r) => r.text).join(''));
    send('captions', {
      body,
      asr: pick.kind === 'asr',
      lang: pick.languageCode || '',
      label: name || pick.languageCode || '',
      passive: false
    });
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || !d.__subflow || d.dir !== 'content') return;
    if (d.type === 'requestCaptions') {
      provideCaptions();
    }
  });
})();
