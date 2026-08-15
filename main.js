// DeepSeek Harness 窗口：把 DSH Web 界面装进 Win11 风格的毛玻璃桌面窗口。
// - 窗口级玻璃：透明窗口 + 桌面快照（可控 CSS 模糊）；有壁纸时用壁纸。
// - 应用内可调：透明度（玻璃浓度）、模糊（桌面毛玻璃强度）、背景（渐变预设/本地图片）、强调色。
// - 设置持久化：settings.json（本目录）。
const { app, BrowserWindow, ipcMain, dialog, shell, desktopCapturer, screen } = require('electron');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const DSH_URL = 'http://127.0.0.1:3080/';
const APP_NAME = 'DeepSeek Harness';
const TITLEBAR_H = 36;

// 打包(安装包)模式：运行在只读 asar 内，可写数据放到 userData；服务器用随包资源
const isPackaged = app.isPackaged;
if (isPackaged) {
  // 与开发版(userData=deepseek-harness)隔离，避免实例锁/缓存冲突
  try { app.setPath('userData', path.join(app.getPath('appData'), 'DeepSeek Harness')); } catch { /* 忽略 */ }
}
const RES_DIR = isPackaged ? process.resourcesPath : __dirname;
const DATA_DIR = isPackaged ? app.getPath('userData') : __dirname;
const SETTINGS_PATH = path.join(DATA_DIR, 'settings.json');
const BGS_DIR = path.join(DATA_DIR, 'assets', 'bg');
const ICON_PATH = path.join(__dirname, 'assets', 'deepseek-harness.ico');

// DSH 服务启动：开发模式 = 本机 checkout 源码；安装包 = 随包 node + 随包 dsh 服务
let DSH_NODE, DSH_ARGS, DSH_CWD, DSH_ENV;
let DSH_BUNDLE = null;      // 安装包：dsh 单文件压缩包
let DSH_EXTRACT_DIR = null; // 安装包：首次运行时解压出的 dsh 目录
if (isPackaged) {
  DSH_NODE = path.join(RES_DIR, 'runtime', 'node.exe');
  DSH_BUNDLE = path.join(RES_DIR, 'dsh-bundle.zip');
  DSH_EXTRACT_DIR = path.join(app.getPath('userData'), 'runtime', 'dsh');
  DSH_CWD = DSH_EXTRACT_DIR;
  DSH_ARGS = [path.join(DSH_EXTRACT_DIR, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), 'web', '--port', '3080'];
  // 全新 DSH_HOME（不含任何 API 凭据/会话）：%APPDATA%\DeepSeek Harness\dsh-home
  const home = path.join(app.getPath('appData'), APP_NAME, 'dsh-home');
  try { fs.mkdirSync(home, { recursive: true }); } catch { /* 目录创建失败时用系统默认 ~/.dsh */ }
  DSH_ENV = { ...process.env, DSH_HOME: home };
} else {
  DSH_NODE = 'C:\\Program Files\\nodejs\\node.exe';
  DSH_ARGS = ['--import', 'tsx/esm', 'apps/cli/src/bin.ts', 'web', '--port', '3080'];
  DSH_CWD = 'C:\\Users\\GuRan\\deepseek-harness\\deepseek-harness';
  DSH_ENV = process.env;
}

// 本地调试用：允许通过 http://127.0.0.1:9223 检查窗口内部 DOM
app.commandLine.appendSwitch('remote-debugging-port', '9223');

const DEFAULTS = {
  transparency: 0.25,
  blur: 8,
  material: 'clear',
  background: { kind: 'preset', id: 'acrylic' },
  accent: 'violet'
};

const ACCENTS = ['violet', 'cyan', 'pink', 'teal', 'amber'];
const PRESETS = ['acrylic', 'deep-space', 'aurora', 'sunset'];

/** 按文件头魔数判断图片 MIME，不依赖扩展名（QQ 等来源的文件常命名不规范）。 */
function sniffImageMime(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 6 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'image/gif';
  if (buf.length > 12 && buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp';
  if (buf.length > 2 && buf[0] === 0x42 && buf[1] === 0x4d) return 'image/bmp';
  return 'image/jpeg';
}
function extForMime(mime) {
  return mime === 'image/png' ? '.png' : mime === 'image/gif' ? '.gif' : mime === 'image/webp' ? '.webp' : mime === 'image/bmp' ? '.bmp' : '.jpg';
}

const gotSingle = app.requestSingleInstanceLock();
if (!gotSingle) {
  app.quit();
}

// ---------- 设置读写 ----------
let firstRun = false;
function loadSettings() {
  try {
    if (isPackaged && !fs.existsSync(SETTINGS_PATH)) {
      // 安装包首启：把随包的外观默认设置复制到 userData（asar 只读，用读+写代替 copyFile）
      try {
        fs.mkdirSync(path.dirname(SETTINGS_PATH), { recursive: true });
        fs.writeFileSync(SETTINGS_PATH, fs.readFileSync(path.join(__dirname, 'settings.json')));
        firstRun = true;
      } catch { /* 无随包设置时走 DEFAULTS */ }
    }
    const raw = JSON.parse(fs.readFileSync(SETTINGS_PATH, 'utf8'));
    const s = { ...DEFAULTS, ...raw };
    if (typeof s.transparency !== 'number') s.transparency = DEFAULTS.transparency;
    s.transparency = Math.min(0.9, Math.max(0.1, s.transparency));
    if (typeof s.blur !== 'number') s.blur = DEFAULTS.blur;
    s.blur = Math.min(30, Math.max(0, s.blur));
    if (!['clear', 'acrylic'].includes(s.material)) s.material = DEFAULTS.material;
    if (!ACCENTS.includes(s.accent)) s.accent = DEFAULTS.accent;
    if (!s.background || (s.background.kind === 'preset' && !PRESETS.includes(s.background.id))) {
      s.background = DEFAULTS.background;
    }
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

let settings = loadSettings();

function saveSettings() {
  try {
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(settings, null, 2), 'utf8');
  } catch (err) {
    console.error('save settings failed:', err.message);
  }
}

/** 把设置打包发给渲染层；图片背景读成 dataURL。 */
function settingsPayload() {
  const s = { ...settings, background: { ...settings.background } };
  if (s.background.kind === 'image') {
    try {
      const file = s.background.file;
      if (file && fs.existsSync(file) && fs.statSync(file).size < 25 * 1024 * 1024) {
        const buf = fs.readFileSync(file);
        const mime = sniffImageMime(buf);
        s.background.dataUrl = 'data:' + mime + ';base64,' + buf.toString('base64');
      } else {
        s.background = { kind: 'preset', id: 'deep-space' };
      }
    } catch {
      s.background = { kind: 'preset', id: 'deep-space' };
    }
  }
  return s;
}

// ---------- DSH 服务 ----------
function isUp() {
  return new Promise((resolve) => {
    const req = http.get(DSH_URL, (res) => { res.resume(); resolve(res.statusCode === 200); });
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

let dshExtracted = false;

/** 安装包首启：把随包 dsh-bundle.zip 解压到 userData（一次性的，之后直接复用）。 */
async function extractDshOnce() {
  if (dshExtracted || !isPackaged) return;
  const bin = path.join(DSH_EXTRACT_DIR, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  if (fs.existsSync(bin)) { dshExtracted = true; return; }
  try {
    const AdmZip = require('adm-zip');
    const zip = new AdmZip(DSH_BUNDLE);
    fs.mkdirSync(DSH_EXTRACT_DIR, { recursive: true });
    zip.extractAllTo(DSH_EXTRACT_DIR, true);
    dshExtracted = fs.existsSync(bin);
    if (!dshExtracted) throw new Error('extract incomplete');
    console.log('dsh bundle extracted to', DSH_EXTRACT_DIR);
  } catch (e) {
    console.error('dsh extract failed:', e.message);
  }
}

async function ensureDsh() {
  if (await isUp()) return true;
  // 安装包首启：先解压随包 dsh 服务（约 1-2 分钟，仅一次）
  await extractDshOnce();
  spawn(DSH_NODE, DSH_ARGS, {
    cwd: DSH_CWD, detached: true, stdio: 'ignore', windowsHide: true, env: DSH_ENV
  }).unref();
  for (let i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await isUp()) return true;
  }
  return false;
}

// ---------- 注入脚本：Win11 标题栏 + 外观面板 + 动态玻璃样式 ----------
const INJECT_JS = `
(async () => {
  if (document.getElementById('agnes-app')) return;

  const API = window.agnesWindow;
  const ACCENT_MAP = {
    violet: { c: '#7c5cff', h: '#8d70ff' },
    cyan:   { c: '#22b8e6', h: '#3ec9f0' },
    pink:   { c: '#d646c4', h: '#e064d2' },
    teal:   { c: '#14b8a6', h: '#2cc9b8' },
    amber:  { c: '#e08a0a', h: '#f09d24' }
  };
  const PRESET_BG = {
    acrylic: 'none',
    'deep-space': 'radial-gradient(1200px 800px at 12% 8%, rgba(124,92,255,0.35), transparent 55%),radial-gradient(1000px 700px at 88% 18%, rgba(56,212,255,0.28), transparent 55%),radial-gradient(1100px 900px at 50% 100%, rgba(255,94,199,0.30), transparent 60%),linear-gradient(160deg, #1a1c3e 0%, #151630 45%, #1d1333 100%)',
    aurora: 'radial-gradient(1000px 700px at 15% 20%, rgba(20,184,166,0.40), transparent 55%),radial-gradient(900px 700px at 85% 75%, rgba(124,92,255,0.45), transparent 60%),linear-gradient(200deg, #101b2c 0%, #141a33 55%, #1b1230 100%)',
    sunset: 'radial-gradient(900px 700px at 80% 20%, rgba(255,158,74,0.38), transparent 55%),radial-gradient(1000px 800px at 15% 85%, rgba(214,70,196,0.36), transparent 60%),linear-gradient(160deg, #231527 0%, #2b1830 50%, #1d1430 100%)'
  };

  let S = { transparency: 0.25, blur: 8, material: 'clear', background: { kind: 'preset', id: 'acrylic' }, accent: 'violet' };
  // 最近一帧桌面快照（主进程定时发来），用于毛玻璃底片
  let DESKTOP = null;

  function hexRgba(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  // 扫描主题样式表：收集所有声明了任意 --dsw-alias-* 变量的选择器。
  // DSH 主题把这些变量定义在 #root 及更深的选择器上，只覆盖 html 没用——
  // 必须用与主题完全相同的选择器 + !important 才能压过它们。
  function themeSelectors() {
    const sels = new Set();
    try {
      for (const sheet of document.styleSheets) {
        let rules = null;
        try { rules = sheet.cssRules; } catch (e) { continue; }
        const walk = (list) => {
          for (const r of list) {
            if (r.cssRules) { walk(r.cssRules); continue; }
            if (r.style && typeof r.style.length === 'number') {
              for (let i = 0; i < r.style.length; i++) {
                const p = r.style[i];
                if (p && p.indexOf('--dsw-') === 0) { sels.add(r.selectorText); break; }
              }
            }
          }
        };
        walk(rules);
      }
    } catch (e) { /* 跨域样式表等忽略 */ }
    sels.add('html');
    sels.add('#root');
    return [...sels];
  }

  // ---------- 构建全部 CSS ----------
  function buildCss(s) {
    const t = s.transparency;
    const b = Math.round(Number.isFinite(s.blur) ? s.blur : 8);
    const a = ACCENT_MAP[s.accent] || ACCENT_MAP.violet;
    const SEL = themeSelectors().join(',');

    let wall = 'none';
    if (s.background && s.background.kind === 'image' && s.background.dataUrl) {
      wall = 'url(' + s.background.dataUrl + ') center / cover fixed no-repeat';
    } else if (s.background && s.background.kind === 'preset') {
      wall = PRESET_BG[s.background.id] || PRESET_BG['deep-space'];
    }

    // 桌面快照层仅在"透明亚克力"背景 + 模糊 > 0 + 已有快照时显示
    const showDesktop = b > 0 && DESKTOP !== null &&
      s.background && s.background.kind === 'preset' && s.background.id === 'acrylic';

    return [
      // ===== 主题变量覆盖：挂在主题自己的选择器上 =====
      SEL + '{',
      // 背景（白色玻璃：透明度跟随 t，t 越小越透，桌面透进来）
      '--dsw-alias-bg-base: rgba(255,255,255,' + t.toFixed(2) + ')!important;',
      '--dsw-alias-bg-module-platform: rgba(255,255,255,' + (t * 0.85).toFixed(3) + ')!important;',
      '--dsw-alias-bg-layer-1: rgba(242,245,252,' + Math.max(t * 0.7, 0.12).toFixed(3) + ')!important;',
      '--dsw-alias-bg-layer-2: rgba(235,239,249,' + Math.max(t * 0.8, 0.15).toFixed(3) + ')!important;',
      '--dsw-alias-bg-layer-3: rgba(228,233,246,' + Math.max(t * 0.9, 0.18).toFixed(3) + ')!important;',
      '--dsw-alias-bg-overlay: rgba(255,255,255,0.88)!important;',
      '--dsw-alias-bg-mask-1: rgba(240,243,250,' + Math.max(t * 0.6, 0.12).toFixed(2) + ')!important;',
      '--dsw-alias-bg-mask-2: rgba(240,243,250,' + Math.max(t * 0.7, 0.15).toFixed(2) + ')!important;',
      '--dsw-alias-bg-mask-3: rgba(240,243,250,' + Math.max(t * 0.8, 0.18).toFixed(2) + ')!important;',
      '--dsw-alias-bg-mask-drop: rgba(240,243,250,' + Math.max(t * 0.65, 0.14).toFixed(2) + ')!important;',
      '--dsw-alias-bg-mask-photo: rgba(240,243,250,' + Math.max(t * 0.5, 0.10).toFixed(2) + ')!important;',
      '--dsw-alias-bg-multi-select: ' + hexRgba(a.c, 0.18) + '!important;',
      '--dsw-alias-bg-skeleton: rgba(0,0,0,0.06)!important;',
      // 文字颜色：交给应用自己的浅色主题（不覆盖）
      // 描边（白底上用浅灰）
      '--dsw-alias-border-l1: rgba(0,0,0,0.10)!important;',
      '--dsw-alias-border-l2: rgba(0,0,0,0.08)!important;',
      '--dsw-alias-border-l2-darkmode-thin: rgba(0,0,0,0.06)!important;',
      '--dsw-alias-border-l3: rgba(0,0,0,0.06)!important;',
      '--dsw-alias-border-l4: rgba(0,0,0,0.05)!important;',
      '--dsw-alias-border-inverted: rgba(0,0,0,0.85)!important;',
      '--dsw-alias-border-inverted2: rgba(0,0,0,0.65)!important;',
      // 交互
      '--dsw-alias-interactive-bg-hover: rgba(0,0,0,0.05)!important;',
      '--dsw-alias-interactive-bg-active: rgba(0,0,0,0.08)!important;',
      '--dsw-alias-interactive-bg-hover-accent: ' + hexRgba(a.c, 0.14) + '!important;',
      '--dsw-alias-interactive-bg-hover-danger: rgba(255,94,103,0.12)!important;',
      '--dsw-alias-interactive-bg-hover-solid: rgba(0,0,0,0.10)!important;',
      // 按钮与强调色
      '--dsw-alias-brand-primary: ' + a.c + '!important;',
      '--dsw-alias-button-primary-fill: ' + a.c + '!important;',
      '--dsw-alias-button-primary-hover: ' + a.h + '!important;',
      '--dsw-alias-button-primary-dimmed: ' + hexRgba(a.c, 0.35) + '!important;',
      '--dsw-alias-button-elevated-fill: rgba(255,255,255,0.95)!important;',
      '--dsw-alias-button-floating-fill: rgba(255,255,255,0.92)!important;',
      '--dsw-alias-button-floating-hover: rgba(255,255,255,1.00)!important;',
      '--dsw-alias-button-tool-bar-fill: rgba(0,0,0,0.04)!important;',
      '--dsw-alias-button-tool-bar-hover: rgba(0,0,0,0.08)!important;',
      '--dsw-alias-button-ghost-active-fill: ' + hexRgba(a.c, 0.14) + '!important;',
      '--dsw-alias-button-ghost-active-hover: ' + hexRgba(a.c, 0.20) + '!important;',
      '--dsw-alias-button-ghost-active-border: ' + hexRgba(a.c, 0.45) + '!important;',
      '--dsw-alias-button-info-fill: rgba(56,132,255,0.12)!important;',
      '--dsw-alias-button-info-hover: rgba(56,132,255,0.18)!important;',
      '--dsw-alias-button-contrast-fill: rgba(0,0,0,0.88)!important;',
      '--dsw-alias-toast-bg: rgba(255,255,255,0.96)!important;',
      '--dsw-alias-tooltip-bg: rgba(255,255,255,0.98)!important;',
      // specific 变量族（侧栏/气泡/输入框等直接引用这些）
      '--dsw-specific-sidebar-fill: rgba(246,248,253,' + Math.max(t * 0.6, 0.12).toFixed(3) + ')!important;',
      '--dsw-specific-sidebar-nav-item-hover: rgba(0,0,0,0.05)!important;',
      '--dsw-specific-sidebar-nav-item-active: rgba(0,0,0,0.07)!important;',
      '--dsw-specific-sidebar-nav-item-active-accent: ' + hexRgba(a.c, 0.15) + '!important;',
      '--dsw-specific-input-major: rgba(255,255,255,0.78)!important;',
      '--dsw-specific-bubble: rgba(240,243,250,' + Math.max(t * 0.75, 0.14).toFixed(3) + ')!important;',
      '--dsw-specific-bubble-highlight: rgba(228,233,246,' + Math.max(t * 0.9, 0.18).toFixed(3) + ')!important;',
      '--dsw-specific-menu: rgba(255,255,255,0.90)!important;',
      '--dsw-specific-selector: rgba(255,255,255,0.90)!important;',
      '--dsw-specific-tip: ' + hexRgba(a.c, 0.14) + '!important;',
      '--dsw-specific-login-input: rgba(0,0,0,0.04)!important;',
      '}',

      // ===== 结构 =====
      'html,body{background:transparent!important;}',
      '#root{box-sizing:border-box!important;height:100vh!important;padding-top:36px!important;border-radius:12px;overflow:hidden;position:relative;z-index:1;}',
      'body.agnes-maximized #root{border-radius:0!important;}',
      // 输入胶囊玻璃：半透明白 + backdrop 模糊，聊天记录滚到下方时模糊不可读（无全宽白条）
      '[data-composer-card]{-webkit-backdrop-filter:blur(' + Math.max(b, 6) + 'px)!important;backdrop-filter:blur(' + Math.max(b, 6) + 'px)!important;}',
      // 桌面快照层：毛玻璃底片（与真实桌面对齐，模糊由滑块控制）
      '#agnes-desktop{position:fixed;inset:0;z-index:0;background-repeat:no-repeat;filter:blur(' + b + 'px) saturate(1.1);' + (showDesktop ? '' : 'display:none;') + '}',
      '#agnes-backdrop{position:fixed;inset:0;z-index:0;background:' + wall + ';}',
      '#agnes-tint{position:fixed;inset:0;z-index:0;background:rgba(255,255,255,' + (t * 0.4).toFixed(2) + ');}',
      '#agnes-app{--agnes-accent:' + a.c + ';}',

      // ===== 标题栏（Win11 风格）=====
      '#agnes-titlebar{position:fixed;top:0;left:0;right:0;height:36px;z-index:2147483000;display:flex;align-items:center;justify-content:space-between;padding-left:12px;background:rgba(255,255,255,0.60);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);border-bottom:1px solid rgba(0,0,0,0.08);border-radius:12px 12px 0 0;-webkit-app-region:drag;font-family:"Segoe UI",system-ui,"PingFang SC","Microsoft YaHei",sans-serif;}',
      'body.agnes-maximized #agnes-titlebar{border-radius:0;}',
      '#agnes-titlebar .t-left{display:flex;align-items:center;gap:9px;}',
      '#agnes-titlebar .t-icon{width:18px;height:18px;border-radius:5px;background:linear-gradient(120deg,#5b7cff,#2f50e6);display:grid;place-items:center;color:#fff;font-size:8.5px;font-weight:700;letter-spacing:-0.3px;font-family:"Segoe UI",system-ui,sans-serif;}',
      '#agnes-titlebar .t-title{font-size:12.5px;color:rgba(15,17,40,0.88);user-select:none;}',
      '#agnes-titlebar .t-right{display:flex;height:100%;-webkit-app-region:no-drag;}',
      '#agnes-titlebar .t-btn{width:44px;height:100%;border:0;background:transparent;color:rgba(15,17,40,0.72);font-family:"Segoe MDL2 Assets","Segoe UI",sans-serif;font-size:10px;cursor:pointer;display:grid;place-items:center;transition:background 0.1s;}',
      '#agnes-titlebar .t-btn:hover{background:rgba(0,0,0,0.06);}',
      '#agnes-titlebar .t-btn:active{background:rgba(0,0,0,0.10);}',
      '#agnes-titlebar .t-close:hover{background:#c42b1c;color:#fff;}',

      // ===== 外观面板 =====
      '#agnes-panel{position:fixed;top:46px;right:8px;width:306px;z-index:2147483001;background:rgba(255,255,255,0.88);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);border:1px solid rgba(0,0,0,0.12);border-radius:12px;padding:14px 16px;color:rgba(15,17,40,0.92);font-family:"Segoe UI",system-ui,"PingFang SC","Microsoft YaHei",sans-serif;box-shadow:0 18px 50px rgba(0,0,0,0.18);}',
      '#agnes-panel .p-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;}',
      '#agnes-panel .p-title{font-size:13.5px;font-weight:600;}',
      '#agnes-panel .p-close{border:0;background:transparent;color:rgba(15,17,40,0.55);cursor:pointer;font-family:"Segoe MDL2 Assets","Segoe UI",sans-serif;font-size:10px;width:26px;height:26px;border-radius:6px;}',
      '#agnes-panel .p-close:hover{background:rgba(0,0,0,0.08);color:rgba(15,17,40,0.95);}',
      '#agnes-panel .p-row{margin-bottom:14px;}',
      '#agnes-panel .p-label{display:flex;justify-content:space-between;font-size:12px;color:rgba(15,17,40,0.65);margin-bottom:8px;}',
      '#agnes-panel input[type=range]{width:100%;accent-color:var(--agnes-accent,#7c5cff);}',
      '#agnes-panel .p-presets{display:flex;flex-wrap:wrap;gap:8px;}',
      '#agnes-panel .p-chip{padding:6px 12px;border:1px solid rgba(0,0,0,0.14);border-radius:999px;background:rgba(0,0,0,0.04);color:rgba(15,17,40,0.85);font-size:12px;cursor:pointer;transition:all 0.15s;}',
      '#agnes-panel .p-chip:hover{background:rgba(0,0,0,0.08);}',
      '#agnes-panel .p-chip.is-active{border-color:var(--agnes-accent,#7c5cff);background:rgba(124,92,255,0.14);}',
      '#agnes-panel .p-del{color:#c42b1c;border-color:rgba(196,43,28,0.42);background:rgba(196,43,28,0.05);}',
      '#agnes-panel .p-del:hover{background:rgba(196,43,28,0.12);}',
      '#agnes-panel .p-bginfo{font-size:11px;color:rgba(15,17,40,0.55);margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:272px;display:flex;align-items:center;gap:5px;}',
      '#agnes-panel .p-bginfo .ok{color:#14a34a;font-size:12px;font-family:"Segoe MDL2 Assets","Segoe UI",sans-serif;}',
      '#agnes-panel .p-accents{display:flex;gap:10px;}',
      '#agnes-panel .p-swatch{width:22px;height:22px;border-radius:50%;border:2px solid transparent;cursor:pointer;transition:transform 0.12s;}',
      '#agnes-panel .p-swatch:hover{transform:scale(1.12);}',
      '#agnes-panel .p-swatch.is-active{border-color:#fff;box-shadow:0 0 0 2px var(--agnes-accent,#7c5cff);}'
    ].join('\\n');
  }

  // ---------- 构建 DOM ----------
  const styleEl = document.createElement('style');
  styleEl.id = 'agnes-style';
  document.head.appendChild(styleEl);

  const backdrop = document.createElement('div');
  backdrop.id = 'agnes-backdrop';
  document.body.insertBefore(backdrop, document.body.firstChild);

  // 桌面快照层：模糊毛玻璃的"底片"（与真实桌面严格对齐）
  const desktopEl = document.createElement('div');
  desktopEl.id = 'agnes-desktop';
  document.body.insertBefore(desktopEl, backdrop.nextSibling);

  const tint = document.createElement('div');
  tint.id = 'agnes-tint';
  document.body.insertBefore(tint, desktopEl.nextSibling);

  const appEl = document.createElement('div');
  appEl.id = 'agnes-app';
  appEl.innerHTML =
    '<div id="agnes-titlebar">' +
      '<div class="t-left"><span class="t-icon">DS</span><span class="t-title">DeepSeek Harness</span></div>' +
      '<div class="t-right">' +
        '<button class="t-btn t-gear" id="agnes-gear" title="外观设置">&#xE713;</button>' +
        '<button class="t-btn" data-win="minimize" title="最小化">&#xE921;</button>' +
        '<button class="t-btn" data-win="toggleMaximize" id="agnes-maxbtn" title="最大化">&#xE922;</button>' +
        '<button class="t-btn t-close" data-win="close" title="关闭">&#xE8BB;</button>' +
      '</div>' +
    '</div>' +
    '<div id="agnes-panel" hidden>' +
      '<div class="p-head"><span class="p-title">外观设置</span><button class="p-close" id="agnes-panel-close" title="关闭">&#xE8BB;</button></div>' +
      '<div class="p-row">' +
        '<div class="p-label"><span>材质</span></div>' +
        '<div class="p-presets">' +
          '<button class="p-chip" data-mat="clear">清晰透明</button>' +
          '<button class="p-chip" data-mat="acrylic">亚克力毛玻璃</button>' +
        '</div>' +
      '</div>' +
      '<div class="p-row">' +
        '<div class="p-label"><span>透明度</span><span id="agnes-alpha-val">25%</span></div>' +
        '<input type="range" id="agnes-alpha" min="10" max="90" step="1" value="25">' +
      '</div>' +
      '<div class="p-row">' +
        '<div class="p-label"><span>模糊</span><span id="agnes-blur-val">8px</span></div>' +
        '<input type="range" id="agnes-blur" min="0" max="30" step="1" value="8">' +
      '</div>' +
      '<div class="p-row">' +
        '<div class="p-label"><span>背景</span></div>' +
        '<div class="p-presets">' +
          '<button class="p-chip" data-bg="acrylic">透明亚克力</button>' +
          '<button class="p-chip" data-bg="deep-space">深空</button>' +
          '<button class="p-chip" data-bg="aurora">极光</button>' +
          '<button class="p-chip" data-bg="sunset">日落</button>' +
          '<button class="p-chip" id="agnes-pick">选择图片…</button>' +
          '<button class="p-chip p-del" id="agnes-bg-del" hidden>删除图片</button>' +
        '</div>' +
        '<div class="p-bginfo" id="agnes-bg-info" hidden></div>' +
      '</div>' +
      '<div class="p-row" style="margin-bottom:4px;">' +
        '<div class="p-label"><span>强调色</span></div>' +
        '<div class="p-accents">' +
          '<span class="p-swatch" data-accent="violet" style="background:#7c5cff" title="紫"></span>' +
          '<span class="p-swatch" data-accent="cyan" style="background:#22b8e6" title="青"></span>' +
          '<span class="p-swatch" data-accent="pink" style="background:#d646c4" title="粉"></span>' +
          '<span class="p-swatch" data-accent="teal" style="background:#14b8a6" title="青绿"></span>' +
          '<span class="p-swatch" data-accent="amber" style="background:#e08a0a" title="琥珀"></span>' +
        '</div>' +
      '</div>' +
    '</div>';
  document.body.appendChild(appEl);

  const $ = (id) => document.getElementById(id);

  // ---------- 应用设置 ----------
  function apply(s) {
    S = s;
    styleEl.textContent = buildCss(s);
    $('agnes-alpha').value = Math.round(s.transparency * 100);
    $('agnes-alpha-val').textContent = Math.round(s.transparency * 100) + '%';
    $('agnes-blur').value = Math.round(Number.isFinite(s.blur) ? s.blur : 8);
    $('agnes-blur-val').textContent = Math.round(Number.isFinite(s.blur) ? s.blur : 8) + 'px';
    const bgId = s.background && s.background.kind === 'preset' ? s.background.id : (s.background && s.background.kind === 'image' ? '__image' : 'acrylic');
    document.querySelectorAll('#agnes-panel [data-bg]').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.bg === bgId || (bgId === '__image' && el.id === 'agnes-pick'));
    });
    // 图片背景：显示"删除图片"按钮与保留提示
    const isImg = s.background && s.background.kind === 'image';
    const delBtn = $('agnes-bg-del');
    if (delBtn) delBtn.hidden = !isImg;
    const info = $('agnes-bg-info');
    if (info) {
      info.hidden = !isImg;
      if (isImg && s.background.file) {
        const name = String(s.background.file).split(/[\\/]/).pop();
        info.innerHTML = '<span class="ok">&#xE73E;</span><span title="' + String(s.background.file).replace(/"/g, '&quot;') + '">已保留：' + name + '</span>';
      }
    }
    document.querySelectorAll('#agnes-panel [data-accent]').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.accent === s.accent);
    });
    document.querySelectorAll('#agnes-panel [data-mat]').forEach((el) => {
      el.classList.toggle('is-active', el.dataset.mat === (s.material || 'clear'));
    });
  }

  function persist() {
    const bg = S.background && S.background.kind === 'image'
      ? { kind: 'image', file: S.background.file }
      : { kind: 'preset', id: (S.background && S.background.id) || 'acrylic' };
    if (API) API.setSettings({ transparency: S.transparency, blur: S.blur, background: bg, accent: S.accent });
  }

  // ---------- 事件 ----------
  $('agnes-alpha').addEventListener('input', () => {
    S.transparency = parseInt($('agnes-alpha').value, 10) / 100;
    $('agnes-alpha-val').textContent = Math.round(S.transparency * 100) + '%';
    styleEl.textContent = buildCss(S);
  });
  $('agnes-alpha').addEventListener('change', persist);

  $('agnes-blur').addEventListener('input', () => {
    S.blur = parseInt($('agnes-blur').value, 10);
    $('agnes-blur-val').textContent = S.blur + 'px';
    styleEl.textContent = buildCss(S);
  });
  $('agnes-blur').addEventListener('change', persist);

  document.querySelectorAll('#agnes-panel [data-bg]').forEach((el) => {
    el.addEventListener('click', () => {
      S.background = { kind: 'preset', id: el.dataset.bg };
      apply(S); persist();
    });
  });

  $('agnes-pick').addEventListener('click', async () => {
    if (!API) return;
    const picked = await API.pickImage();
    if (picked && picked.ok) {
      S.background = { kind: 'image', file: picked.file, dataUrl: picked.dataUrl };
      apply(S); persist();
    }
  });

  $('agnes-bg-del').addEventListener('click', async () => {
    if (!API || !API.deleteImage) return;
    const payload = await API.deleteImage();
    if (payload) apply(payload);
  });

  document.querySelectorAll('#agnes-panel [data-accent]').forEach((el) => {
    el.addEventListener('click', () => {
      S.accent = el.dataset.accent;
      apply(S); persist();
    });
  });

  document.querySelectorAll('#agnes-panel [data-mat]').forEach((el) => {
    el.addEventListener('click', () => {
      // 材质现在只是"模糊开关"的快捷方式：清晰透明 ⇔ 模糊 0；毛玻璃 ⇔ 模糊 12
      const mat = el.dataset.mat;
      if (mat === 'clear') S.blur = 0;
      else if (mat === 'acrylic' && (S.blur || 0) === 0) S.blur = 12;
      S.material = mat;
      apply(S); persist();
    });
  });

  const panel = $('agnes-panel');
  const gear = $('agnes-gear');
  gear.addEventListener('click', (e) => { e.stopPropagation(); panel.hidden = !panel.hidden; });
  $('agnes-panel-close').addEventListener('click', () => { panel.hidden = true; });
  document.addEventListener('click', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && e.target !== gear) panel.hidden = true;
  });

  document.querySelectorAll('#agnes-titlebar [data-win]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const act = btn.dataset.win;
      if (!API) return;
      if (act === 'close') API.close();
      else if (act === 'minimize') API.minimize();
      else if (act === 'toggleMaximize') API.toggleMaximize();
    });
  });

  const bar = $('agnes-titlebar');
  bar.addEventListener('dblclick', (e) => {
    if (e.target.closest('.t-btn')) return;
    if (API) API.toggleMaximize();
  });

  if (API && API.onMaximize) {
    API.onMaximize((max) => {
      document.body.classList.toggle('agnes-maximized', max);
      $('agnes-maxbtn').innerHTML = max ? '&#xE923;' : '&#xE922;';
    });
  }
  if (API && API.onSettings) {
    API.onSettings((s) => apply(s));
  }
  if (API && API.onDesktop) {
    API.onDesktop((p) => {
      DESKTOP = p;
      const el = $('agnes-desktop');
      if (!el || !p) return;
      el.style.backgroundImage = 'url(' + p.dataUrl + ')';
      el.style.backgroundSize = p.w + 'px ' + p.h + 'px';
      el.style.backgroundPosition = (-p.offsetX) + 'px ' + (-p.offsetY) + 'px';
      // 快照到达后按当前设置决定是否显示
      styleEl.textContent = buildCss(S);
    });
  }

  // 主题样式是异步注入的：head 里出现新 <style> 就防抖重挂覆盖
  let reapplyTimer = null;
  new MutationObserver(() => {
    if (reapplyTimer) clearTimeout(reapplyTimer);
    reapplyTimer = setTimeout(() => { styleEl.textContent = buildCss(S); }, 120);
  }).observe(document.head, { childList: true, subtree: true });

  // ---------- 初始化 ----------
  if (API && API.getSettings) {
    try { apply(await API.getSettings()); } catch (e) { apply(S); }
  } else {
    apply(S);
  }
})();
`;

// ---------- 桌面快照（可控毛玻璃的"底片"） ----------
// 透明窗口里 CSS backdrop-filter 模糊不了桌面，只能模糊页面内容。
// 办法：把窗口背后的桌面区域截成图发给页面，页面把它铺在底层并施加
// filter: blur(模糊值) —— 模糊量完全由滑块控制，且和真实桌面严格对齐。
let desktopCapTimer = null;
let desktopMoveTimer = null;

async function captureDesktop() {
  try {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win || win.isDestroyed() || !win.isVisible()) return;
    const bounds = win.getBounds();
    const display = screen.getDisplayMatching(bounds);
    // 半分辨率缩略图足够（铺回去按 DIP 尺寸放大，模糊后无差别）
    const thumb = {
      width: Math.max(320, Math.round(display.bounds.width * 0.5)),
      height: Math.max(200, Math.round(display.bounds.height * 0.5))
    };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: thumb });
    const src = sources.find(s => s.display_id === String(display.id)) || sources[0];
    if (!src || src.thumbnail.isEmpty()) return;
    const payload = {
      dataUrl: src.thumbnail.toDataURL(),
      offsetX: bounds.x - display.bounds.x,   // 窗口左上角在显示器内的位置
      offsetY: bounds.y - display.bounds.y,
      w: display.bounds.width,                // 底片铺成的物理尺寸（DIP）
      h: display.bounds.height
    };
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('agnes:desktop', payload);
  } catch { /* 捕获失败（权限/最小化等）静默忽略 */ }
}

function scheduleDesktopCapture() {
  if (desktopMoveTimer) clearTimeout(desktopMoveTimer);
  desktopMoveTimer = setTimeout(captureDesktop, 200);
}

function startDesktopCapture(win) {
  stopDesktopCapture();
  captureDesktop();
  desktopCapTimer = setInterval(captureDesktop, 3000); // 每 3 秒刷新，桌面"活着"
  win.on('move', scheduleDesktopCapture);
  win.on('resize', scheduleDesktopCapture);
}

function stopDesktopCapture() {
  if (desktopCapTimer) { clearInterval(desktopCapTimer); desktopCapTimer = null; }
  if (desktopMoveTimer) { clearTimeout(desktopMoveTimer); desktopMoveTimer = null; }
}

// ---------- 窗口 ----------
async function createWindow() {
  // 统一透明窗口：毛玻璃由页面层（桌面快照 + CSS 模糊）实现，不用系统 acrylic
  const win = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1040,
    minHeight: 620,
    frame: false,
    backgroundColor: '#00000000',
    transparent: true,
    title: APP_NAME,
    icon: fs.existsSync(ICON_PATH) ? ICON_PATH : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  win.once('ready-to-show', () => win.show());
  // 兜底：页面加载慢/失败时窗口也要显示出来
  setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) win.show(); }, 2500);

  // 桌面快照跟随窗口
  startDesktopCapture(win);

  // 任务栏/Alt-Tab 显示 DeepSeek Harness
  win.on('page-title-updated', (e) => { e.preventDefault(); win.setTitle(APP_NAME); });

  win.on('maximize', () => win.webContents.send('agnes:maximized', true));
  win.on('unmaximize', () => win.webContents.send('agnes:maximized', false));

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1:3080')) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });

  win.webContents.on('did-finish-load', () => {
    win.webContents.executeJavaScript(INJECT_JS).catch(() => {});
  });

  // 服务未就绪时反复重试加载（开机自启/冷启动场景）
  const loaded = await loadWithRetry(win, DSH_URL);
  if (!loaded) win.webContents.loadURL(DSH_URL).catch(() => {});
}

/** 服务未就绪时反复重试加载页面；成功或超过次数上限后返回。 */
async function loadWithRetry(win, url, attempts = 90) {
  for (let i = 0; i < attempts; i++) {
    try {
      await win.loadURL(url);
      return true;
    } catch (e) {
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  return false;
}

// ---------- 设置 IPC ----------
ipcMain.handle('settings:get', () => settingsPayload());
ipcMain.handle('settings:set', (e, patch) => {
  if (patch && typeof patch === 'object') {
    if (typeof patch.transparency === 'number') {
      settings.transparency = Math.min(0.9, Math.max(0.1, patch.transparency));
    }
    if (typeof patch.blur === 'number') {
      settings.blur = Math.min(30, Math.max(0, patch.blur));
    }
    if (ACCENTS.includes(patch.accent)) settings.accent = patch.accent;
    if (patch.background && typeof patch.background === 'object') {
      if (patch.background.kind === 'preset' && PRESETS.includes(patch.background.id)) {
        settings.background = { kind: 'preset', id: patch.background.id };
      } else if (patch.background.kind === 'image' && typeof patch.background.file === 'string') {
        settings.background = { kind: 'image', file: patch.background.file };
      }
    }
  }
  saveSettings();
  const payload = settingsPayload();
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('agnes:settings', payload);
  return payload;
});

ipcMain.handle('bg:pick', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const result = await dialog.showOpenDialog(win, {
    title: '选择背景图片',
    properties: ['openFile'],
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }]
  });
  if (result.canceled || result.filePaths.length === 0) return { ok: false };
  const file = result.filePaths[0];
  try {
    const stat = fs.statSync(file);
    if (stat.size > 25 * 1024 * 1024) return { ok: false, error: '图片超过 25MB' };
    const buf = fs.readFileSync(file);
    const mime = sniffImageMime(buf);
    // 复制到应用自有目录：选择后保留——源文件被移动/删除也不影响背景
    fs.mkdirSync(BGS_DIR, { recursive: true });
    const copy = path.join(BGS_DIR, 'bg-' + Date.now() + extForMime(mime));
    fs.writeFileSync(copy, buf);
    return { ok: true, file: copy, dataUrl: 'data:' + mime + ';base64,' + buf.toString('base64') };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// 删除已选的背景图片：清除应用内副本并回到默认透明亚克力
ipcMain.handle('bg:delete', () => {
  const b = settings.background;
  if (b && b.kind === 'image' && typeof b.file === 'string') {
    // 只删应用自己保存的副本（assets/bg 下），绝不动用户的原图
    const f = path.normalize(b.file);
    const dir = path.normalize(BGS_DIR) + path.sep;
    if (f.startsWith(dir)) {
      try { fs.unlinkSync(f); } catch { /* 文件可能已不存在，忽略 */ }
    }
  }
  settings.background = { kind: 'preset', id: 'acrylic' };
  saveSettings();
  const payload = settingsPayload();
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('agnes:settings', payload);
  return payload;
});

// ---------- 材质切换（重建窗口：清晰透明 vs 亚克力毛玻璃） ----------
let recreating = false;
ipcMain.handle('win:set-material', async (e, material) => {
  if (!['clear', 'acrylic'].includes(material)) return settingsPayload();
  settings.material = material;
  saveSettings();
  recreating = true;
  for (const w of BrowserWindow.getAllWindows()) w.destroy();
  await createWindow();
  recreating = false;
  return settingsPayload();
});

// ---------- 窗口控制 IPC ----------
ipcMain.on('win:minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
ipcMain.on('win:toggle-maximize', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w) return;
  if (w.isMaximized()) w.unmaximize();
  else w.maximize();
});
ipcMain.on('win:close', (e) => BrowserWindow.fromWebContents(e.sender)?.close());

// ---------- 启动 ----------
app.whenReady().then(async () => {
  // 安装包首次运行：注册开机自启（同开发环境的"登录即用"）
  if (isPackaged && firstRun) {
    try { app.setLoginItemSettings({ openAtLogin: true, path: process.execPath }); } catch { /* 忽略 */ }
  }
  // 窗口立即创建并显示，服务在后台拉起（开机自启/冷启动更快）
  void ensureDsh();
  await createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (!recreating) app.quit();
});
