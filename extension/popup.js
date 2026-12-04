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
let tabId = null;

const $ = (id) => document.getElementById(id);

function save() {
  chrome.storage.sync.set({ settings });
}

function syncSeg(id, value) {
  document.querySelectorAll('#' + id + ' button').forEach((b) => {
    b.classList.toggle('on', b.dataset.v === value);
  });
}

function bindSeg(id, key) {
  document.querySelectorAll('#' + id + ' button').forEach((b) => {
    b.addEventListener('click', () => {
      settings[key] = b.dataset.v;
      syncSeg(id, settings[key]);
      save();
    });
  });
}

function renderStatus(s) {
  const el = $('status');
  if (!s) {
    el.innerHTML = '当前页面没有可注入的脚本（请刷新页面后再试）';
    return;
  }
  if (!s.hasVideo) {
    el.innerHTML = '当前页面没检测到视频<br>打开视频页面即可自动生效';
    return;
  }
  if (!s.cues) {
    el.innerHTML = '<b>已就绪</b> · 等待字幕轨…<br>若没有自动字幕，可用下方「载入字幕文件」';
    return;
  }
  const pct = s.total ? Math.round((s.done / s.total) * 100) : 100;
  const state = s.failed
    ? `完成，${s.failed} 条失败`
    : s.done < s.total
      ? `翻译中 ${pct}%`
      : '翻译完成，已缓存';
  el.innerHTML =
    `<b>${s.cues}</b> 条字幕 · ${state}` +
    (s.source ? `<br>来源：${s.source}` : '') +
    (s.sourceLangName ? `<br>${s.sourceLangName} → ${s.targetLangName || '译文'}` : '') +
    `<div class="bar"><i style="width:${pct}%"></i></div>`;
}

async function refreshStatus() {
  if (tabId == null) return;
  try {
    const s = await chrome.tabs.sendMessage(tabId, { type: 'status' });
    renderStatus(s);
  } catch (e) {
    renderStatus(null);
  }
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab ? tab.id : null;

  const v = await chrome.storage.sync.get('settings');
  settings = Object.assign({}, DEFAULTS, (v && v.settings) || {});

  $('enabled').checked = !!settings.enabled;
  $('enabled').addEventListener('change', (e) => {
    settings.enabled = e.target.checked;
    save();
  });

  syncSeg('mode', settings.mode);
  syncSeg('engine', settings.engine);
  bindSeg('mode', 'mode');
  bindSeg('engine', 'engine');

  $('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

  $('loadFile').addEventListener('click', () => $('file').click());
  $('file').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f || tabId == null) return;
    const text = await f.text();
    try {
      const r = await chrome.tabs.sendMessage(tabId, { type: 'loadSubtitle', text, name: f.name });
      if (r && r.ok) {
        $('status').innerHTML = `已载入 <b>${r.count}</b> 条字幕 · 翻译中…`;
      } else {
        $('status').innerHTML = '无法解析该字幕文件，支持 .srt / .vtt';
      }
    } catch (err) {
      $('status').innerHTML = '当前页面无法注入，请刷新后重试';
    }
    e.target.value = '';
  });

  await refreshStatus();
  const timer = setInterval(refreshStatus, 800);
  window.addEventListener('unload', () => clearInterval(timer));
}

init();
