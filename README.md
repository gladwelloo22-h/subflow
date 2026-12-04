<p align="center">
  <img src="extension/icons/icon128.png" width="96" height="96" alt="SubFlow Logo">
</p>

<h1 align="center">SubFlow 双语字幕</h1>

<p align="center">
  自动识别视频字幕的原文语言，翻译成你选择的语言；支持日、韩、英、法、德、西等 16 种语言，原文与译文对照显示。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white" alt="Chrome MV3">
  <img src="https://img.shields.io/badge/Edge-supported-0078D7?logo=microsoftedge&logoColor=white" alt="Edge">
  <img src="https://img.shields.io/badge/version-1.4.1-blue" alt="Version">
</p>

---

## 它解决什么问题

看外语视频时，经常需要在「原声字幕」和「译文字幕」之间来回切换。SubFlow 把两者放在同一个画面里：

- 上面显示中文翻译
- 下面显示原文（日语、韩语、英语等均可）
- 两种语言可以分别设置字体、字号、颜色、上下顺序和对齐方式

字幕是整条已知的，所以 SubFlow 会在播放前**一次性翻译全部句子并缓存到本地**。播放时只是按时间轴取句子显示，因此：

- 播放零延迟
- 网络抖动不会漏句
- 重复看同一个视频直接命中缓存，秒出字幕

## 功能

- **YouTube 深度适配**：支持官方字幕和自动生成字幕（ASR）
- **B站字幕适配**：读取 B站播放器字幕接口，需先在 B站登录
- **AI 翻译引擎**：兼容 OpenAI 格式，可接 DeepSeek、通义千问、智谱 GLM 等国内服务
- **智能合并自动字幕**：把无标点的碎片字幕拼成整句再翻译，译文质量更好
- **多语言字幕**：自动检测原文语言，支持简中、繁中、英、日、韩、法、德、西、葡、俄、意、阿、印地、泰、越、印尼语
- **任意原文 + 译文**：例如日语 → 中文、英语 → 日语、韩语 → 日语；原文已是目标语言时只显示一行
- **双语排版**：强制纵向分行，不会再挤在同一行
- **字体与排版自定义**：原文与译文可独立调整字号、顺序、对齐、行距和行高
- **多种翻译引擎**：Google 翻译、MyMemory、AI 翻译（OpenAI 兼容）
- **本地缓存**：最多保存 6000 条翻译，重复观看无需重新翻译
- **通用网页视频**：支持页面已有的 `<track>` 字幕，也可手动载入 `.srt` / `.vtt`
- **全屏兼容**：全屏播放时字幕仍正常显示
- **快捷键**：`Alt+B` 开关字幕，`Alt+M` 切换显示模式

## 安装

### 方式一：下载安装包

1. 前往 [Releases](../../releases) 下载最新的 `SubFlow-v1.4.0.zip`
2. 解压到固定目录，例如 `D:\Apps\subflow-extension`
3. 打开 Chrome 的 `chrome://extensions`，或 Edge 的 `edge://extensions`
4. 开启右上角的「开发者模式」
5. 点击「加载已解压的扩展程序」
6. 选择解压出来的 `subflow-extension` 文件夹

> 安装后请不要删除或移动该文件夹，否则扩展会失效。

### 方式二：从源码运行

```bash
git clone https://github.com/gladwelloo22-h/subflow.git
cd subflow
```

然后按照上面的步骤，加载 `extension` 文件夹即可。

项目是纯原生 JavaScript，**不需要 Node.js、不需要构建、不需要安装依赖**。

## 使用

1. 打开一个带字幕的 YouTube 视频（日语、韩语、英语等均可）
2. 字幕会自动叠加在画面上
3. 点击浏览器工具栏里的 SubFlow 图标，可以：
   - 开关字幕
   - 切换「原文 + 译文 / 仅译文 / 仅原文」
   - 切换翻译引擎
   - 手动载入 `.srt` / `.vtt` 字幕文件
4. 点击「更多设置」，可以调整字体、字号、颜色、顺序、对齐和间距

### 国内网络：配置 AI 翻译

Google 翻译在中国大陆直连通常不可用，国内网络建议使用 AI 翻译：

1. 在设置页把「翻译引擎」切换为 **AI 翻译**
2. 填写 **AI Base URL**，DeepSeek 默认是 `https://api.deepseek.com`
3. 填写 **API Key**
4. 填写 **模型名**，DeepSeek 默认是 `deepseek-flash`
5. 点「测试连接」，看到中文测试结果即表示可用

接口兼容 OpenAI 格式，因此也可以填写通义千问、智谱 GLM 等平台的兼容地址和模型名。

> API Key 只保存在本机浏览器的 `chrome.storage.local` 中，不会写入 GitHub，也不会跨设备同步。AI 翻译按平台资费计费，字幕内容会发送到你配置的服务商。

### B站使用

B站字幕需要登录账号：

1. 先在浏览器登录 B站
2. 打开带原文或 AI 自动字幕的视频，在「更多设置 → 翻译」选择源语言和目标语言
3. SubFlow 会自动读取字幕轨并翻译

如果 B站没有返回字幕，可能是未登录、该视频没有字幕，或账号触发了平台风控。

### 没有字幕的视频怎么办？

当前版本只翻译**页面已有的字幕轨**。如果视频完全没有字幕，需要先准备一份 `.srt` / `.vtt` 文件，再在插件面板里手动载入。

基于 Whisper 的实时语音识别兜底正在计划中。

## 更新

#### 已安装用户

1. 下载新版本安装包并解压
2. 用新文件**覆盖原来的扩展文件夹**，不要换路径
3. 打开 `chrome://extensions`
4. 点击 SubFlow 卡片上的刷新按钮
5. 刷新视频页面

覆盖同一路径可以保留扩展 ID、设置和翻译缓存。

#### 从 GitHub 获取源码

```bash
git pull
```

然后同样在 `chrome://extensions` 里点击刷新。

## 技术栈

- Chrome Extension Manifest V3
- Vanilla JavaScript
- Shadow DOM（隔离字幕样式，避免被页面 CSS 污染）
- `chrome.storage.sync` 同步设置
- `chrome.storage.local` 保存翻译缓存
- Google Translate / MyMemory 免费接口
- OpenAI 兼容 AI 接口（DeepSeek 等）
- B站播放器字幕接口

## 项目结构

```text
subflow/
├── extension/
│   ├── manifest.json       # MV3 清单
│   ├── background.js       # 翻译调度、缓存、快捷键
│   ├── content.js          # 字幕解析、预翻译、双语渲染
│   ├── inject.js           # YouTube 页面上下文取字幕
│   ├── popup.html/js       # 快捷面板
│   ├── options.html/js     # 设置页与实时预览
│   └── icons/              # 扩展图标
├── CHANGELOG.md
└── README.md
```

## 已知限制

- 不处理完全没有字幕的视频（需要语音识别）
- Netflix 等有 DRM 保护的站点无法抓取字幕轨
- B站字幕需要登录，且受平台风控和字幕 availability 影响
- Google 翻译在中国大陆直连通常不可用，国内网络建议使用 AI 翻译
- 免费翻译接口有频率限制，长视频首次打开可能需要等十几秒才能全部翻译完
- AI 翻译按平台资费计费，字幕内容会发送到对应服务商
- 字体是否生效取决于本机是否安装对应字体，未安装时会自动回退

## Roadmap

- [x] YouTube 官方字幕与自动字幕
- [x] B站字幕接口适配（需登录）
- [x] OpenAI 兼容 AI 翻译引擎
- [x] 播放前预翻译与本地缓存
- [x] 原文与译文分别设置字号、顺序、对齐、行距
- [x] 强制纵向分行，修复字幕同行问题
- [x] 自动检测源语言与多语言字幕轨选择
- [x] 16 种目标语言，支持日语中文等任意组合
- [ ] 百度 / 腾讯等官方翻译 API
- [ ] Whisper 语音识别兜底，处理无字幕视频
- [ ] 发布到 Chrome Web Store，支持自动更新

## 免责声明

本项目用于个人学习和视频语言学习辅助。请遵守视频平台的服务条款，不要用于抓取或传播受版权保护的内容。
