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
  engine: 'ai',
  sourceLang: 'auto',
  targetLang: 'zh-CN',
  hideNative: true,
  smartMerge: true,
  showToast: true
};

let settings = Object.assign({}, DEFAULTS);

const AI_DEFAULTS = {
  baseUrl: 'https://api.deepseek.com',
  apiKey: '',
  model: 'deepseek-flash'
};
let aiConfig = Object.assign({}, AI_DEFAULTS);
let aiSaveTimer = null;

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

function saveAi() {
  clearTimeout(aiSaveTimer);
  aiSaveTimer = setTimeout(() => {
    chrome.storage.local.set({ subflow_ai: aiConfig });
  }, 300);
}

function updateAiVisibility() {
  const box = document.getElementById('aiSettings');
  if (box) box.hidden = settings.engine !== 'ai';
}

function bindAi() {
  const map = [
    ['aiBaseUrl', 'baseUrl'],
    ['aiApiKey', 'apiKey'],
    ['aiModel', 'model']
  ];
  map.forEach(([id, key]) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = aiConfig[key] || '';
    el.addEventListener('input', () => {
      aiConfig[key] = el.value.trim();
      saveAi();
    });
  });

  const presetBox = document.getElementById('aiPresets');
  if (presetBox) {
    presetBox.querySelectorAll('button[data-base]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const baseUrl = document.getElementById('aiBaseUrl');
        const model = document.getElementById('aiModel');
        if (!baseUrl || !model) return;
        aiConfig.baseUrl = btn.dataset.base;
        aiConfig.model = btn.dataset.model;
        baseUrl.value = aiConfig.baseUrl;
        model.value = aiConfig.model;
        saveAi();
      });
    });
  }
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
      if (k === 'engine') updateAiVisibility();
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
  const ai = await chrome.storage.local.get('subflow_ai');
  settings = Object.assign({}, DEFAULTS, (v && v.settings) || {});
  aiConfig = Object.assign({}, AI_DEFAULTS, (ai && ai.subflow_ai) || {});
  bind();
  bindAi();
  refreshLabels();
  updateAiVisibility();
  loadCacheSize();

  document.getElementById('clearCache').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'clearCache' });
    await loadCacheSize();
    const s = document.getElementById('saved');
    s.classList.add('on');
    setTimeout(() => s.classList.remove('on'), 1600);
  });

  document.getElementById('testAi').addEventListener('click', async () => {
    const el = document.getElementById('aiTestResult');
    el.className = 'ai-result';
    el.textContent = '测试中…';
    try {
      const r = await chrome.runtime.sendMessage({ type: 'testAi' });
      if (r && r.ok) {
        el.className = 'ai-result ok';
        el.textContent = '连接成功：' + r.result;
      } else {
        el.className = 'ai-result err';
        el.textContent = '失败：' + ((r && r.error) || '未知错误');
      }
    } catch (e) {
      el.className = 'ai-result err';
      el.textContent = '失败：' + String((e && e.message) || e);
    }
  });
}

init();
