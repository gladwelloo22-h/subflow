/* SubFlow — 语言代码、检测与字幕轨选择（页面与后台共用） */
(() => {
  const LANGUAGES = [
    { code: 'zh-CN', name: '简体中文', short: '中文' },
    { code: 'zh-TW', name: '繁体中文', short: '繁中' },
    { code: 'en', name: '英语', short: '英语' },
    { code: 'ja', name: '日语', short: '日语' },
    { code: 'ko', name: '韩语', short: '韩语' },
    { code: 'fr', name: '法语', short: '法语' },
    { code: 'de', name: '德语', short: '德语' },
    { code: 'es', name: '西班牙语', short: '西语' },
    { code: 'pt', name: '葡萄牙语', short: '葡语' },
    { code: 'ru', name: '俄语', short: '俄语' },
    { code: 'it', name: '意大利语', short: '意语' },
    { code: 'ar', name: '阿拉伯语', short: '阿语' },
    { code: 'hi', name: '印地语', short: '印地语' },
    { code: 'th', name: '泰语', short: '泰语' },
    { code: 'vi', name: '越南语', short: '越南语' },
    { code: 'id', name: '印尼语', short: '印尼语' }
  ];
  const names = Object.fromEntries(LANGUAGES.map((l) => [l.code, l.name]));

  function normalizeLang(value) {
    let code = String(value || '').trim().toLowerCase().replace(/_/g, '-');
    if (!code || code === 'auto' || code === 'und' || code === 'und-auto') return '';
    if (/^zh/.test(code)) return code.includes('tw') || code.includes('hk') || code.includes('hant') ? 'zh-TW' : 'zh-CN';
    if (/^en/.test(code)) return 'en';
    if (/^ja/.test(code)) return 'ja';
    if (/^ko/.test(code)) return 'ko';
    if (/^fr/.test(code)) return 'fr';
    if (/^de/.test(code)) return 'de';
    if (/^es/.test(code)) return 'es';
    if (/^pt/.test(code)) return 'pt';
    if (/^ru/.test(code)) return 'ru';
    if (/^it/.test(code)) return 'it';
    if (/^ar/.test(code)) return 'ar';
    if (/^hi/.test(code)) return 'hi';
    if (/^th/.test(code)) return 'th';
    if (/^vi/.test(code)) return 'vi';
    if (/^id/.test(code)) return 'id';
    return code.split('-')[0];
  }

  // 脚本检测只用于无语言标记/自动检测；日文优先于中文，避免汉字被误判。
  function detectLang(text) {
    const s = String(text || '');
    const counts = {
      ja: (s.match(/[\u3040-\u30ff]/g) || []).length,
      ko: (s.match(/[\uac00-\ud7af]/g) || []).length,
      zh: (s.match(/[\u4e00-\u9fff]/g) || []).length,
      ar: (s.match(/[\u0600-\u06ff]/g) || []).length,
      th: (s.match(/[\u0e00-\u0e7f]/g) || []).length,
      ru: (s.match(/[\u0400-\u04ff]/g) || []).length,
      hi: (s.match(/[\u0900-\u097f]/g) || []).length
    };
    const latin = (s.match(/[A-Za-z\u00c0-\u024f]/g) || []).length;
    if (latin > counts.zh) counts.en = latin;
    const best = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    return best && best[1] > 0 ? (best[0] === 'zh' ? 'zh-CN' : best[0]) : '';
  }

  function sameLang(a, b) {
    const x = normalizeLang(a);
    const y = normalizeLang(b);
    return !!x && x === y;
  }

  function label(value) {
    const code = normalizeLang(value);
    return names[code] || code || '未知语言';
  }

  // 分数越高越优先。用户指定源语言时严格匹配；自动模式避开目标语言。
  function pickTrack(tracks, sourceLang, targetLang) {
    let wanted = normalizeLang(sourceLang);
    const target = normalizeLang(targetLang);
    if (wanted && !tracks.some((t) => sameLang(wanted, t.languageCode || t.language || t.lan || t.lang || ''))) {
      wanted = ''; // 指定语言不存在时回退到自动选择，而不是盲选第一条
    }
    const scored = tracks.map((track, index) => {
      const raw = track.languageCode || track.language || track.lan || track.lang || '';
      const lang = normalizeLang(raw);
      let score = 0;
      if (wanted) {
        if (sameLang(wanted, lang)) score += 1000;
        else if (wanted.split('-')[0] === lang.split('-')[0]) score += 800;
      } else {
        score += lang ? 100 : 20;
        if (lang && !sameLang(lang, target)) score += 80;
        if (lang && sameLang(lang, target)) score -= 300;
        if (lang === 'en') score += 20;
        if (lang === 'ja') score += 10;
      }
      if (track.kind && track.kind === 'asr') score -= 40;
      if (/^ai-/i.test(raw)) score -= 40;
      return { track, score, index };
    });
    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    return scored.length ? scored[0].track : null;
  }

  globalThis.SubFlowLangs = { LANGUAGES, names, normalizeLang, detectLang, sameLang, label, pickTrack };
})();
