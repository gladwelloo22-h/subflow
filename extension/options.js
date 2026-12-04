const DEFAULTS = {
  enabled: true,
  mode: 'bilingual',
  fontScale: 1,
  bottomOffset: 0.1,
  zhColor: '#ffffff',
  enColor: '#d7e0ea',
  bgOpacity: 0.55,
  zhFont: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
  enFont: '"Segoe UI", "Helvetica Neue", Arial, sans-serif',
  zhSize: 1,
  enSize: 0.78,
  lineOrder: 'zh-top',
  lineGap: 0.2,
  lineHeight: 1.32,
  textAlign: 'center',
  engine: 'google',
  sourceLang: 'en',
  targetLang: 'zh-CN',
  hideNative: true,
  smartMerge: true,
  showToast: true
};

let settings = Object.assign({}, DEFAULTS);

const FORMAT = {
  fontScale: (v) => Number(v).toFixed(2) + '×',
  bottomOffset: (v) => Math.round(v * 100) + '%',
  bgOpacity: (v) => Math.round(v * 100) + '%',
  zhSize: (v) => Number(v).toFixed(2) + '×',
  enSize: (v) => Number(v).toFixed(2) + '×',
  lineGap: (v) => Number(v).toFixed(2) + 'em',
  lineHeight: (v) => Number(v).toFixed(2)
};

function save() {
  chrome.storage.sync.set({ settings });
}

function safeFont(value, fallback) {
  const s = String(value || '').trim().replace(/[{};<>]/g, '');
  return s || fallback;
}

function updatePreview() {
  const box = document.getElementById('previewBox');
  const zh = document.getElementById('previewZh');
  const en = document.getElementById('previewEn');
  if (!box || !zh || !en) return;

  const zhTop = settings.lineOrder !== 'en-top';
  zh.style.order = zhTop ? '0' : '1';
  en.style.order = zhTop ? '1' : '0';
  zh.style.fontSize = Number(settings.zhSize) + 'em';
  en.style.fontSize = Number(settings.enSize) + 'em';
  zh.style.fontFamily = safeFont(settings.zhFont, DEFAULTS.zhFont);
  en.style.fontFamily = safeFont(settings.enFont, DEFAULTS.enFont);
  zh.style.color = settings.zhColor;
  en.style.color = settings.enColor;
  zh.style.background = `rgba(0,0,0,${settings.bgOpacity})`;
  en.style.background = `rgba(0,0,0,${settings.bgOpacity})`;
  box.style.gap = Number(settings.lineGap) + 'em';
  box.style.lineHeight = String(settings.lineHeight);
  box.style.textAlign = settings.textAlign;
  box.style.alignItems =
    settings.textAlign === 'left' ? 'flex-start' : settings.textAlign === 'right' ? 'flex-end' : 'center';
}

function refreshLabels() {
  document.querySelectorAll('[data-v]').forEach((el) => {
    const k = el.dataset.v;
    const f = FORMAT[k];
    el.textContent = f ? f(settings[k]) : settings[k];
  });
  updatePreview();
}

function bind() {
  document.querySelectorAll('[data-k]').forEach((el) => {
    const k = el.dataset.k;
    const isCheck = el.type === 'checkbox';
    if (isCheck) {
      el.checked = !!settings[k];
    } else {
      el.value = settings[k];
      // 兼容之前手动输入过字体名的人：保留旧值并标记为自定义
      if (el.tagName === 'SELECT' && el.value !== String(settings[k])) {
        const opt = document.createElement('option');
        opt.value = settings[k];
        opt.textContent = '自定义（保留旧设置）';
        el.appendChild(opt);
        el.value = settings[k];
      }
    }

    const handler = () => {
      if (isCheck) settings[k] = el.checked;
      else if (el.type === 'range') settings[k] = parseFloat(el.value);
      else settings[k] = el.value;
      refreshLabels();
      save();
    };
    el.addEventListener(isCheck || el.tagName === 'SELECT' ? 'change' : 'input', handler);
  });
}

async function loadCacheSize() {
  try {
    const r = await chrome.runtime.sendMessage({ type: 'cacheStats' });
    document.getElementById('cacheSize').textContent = r && typeof r.size === 'number' ? r.size : '-';
  } catch (e) {
    document.getElementById('cacheSize').textContent = '-';
  }
}

async function init() {
  const v = await chrome.storage.sync.get('settings');
  settings = Object.assign({}, DEFAULTS, (v && v.settings) || {});
  bind();
  refreshLabels();
  loadCacheSize();

  document.getElementById('clearCache').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'clearCache' });
    await loadCacheSize();
    const s = document.getElementById('saved');
    s.classList.add('on');
    setTimeout(() => s.classList.remove('on'), 1600);
  });
}

init();
