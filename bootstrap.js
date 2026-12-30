























'use strict';

const { app, protocol, dialog, nativeImage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const Module = require('node:module');
const vm = require('node:vm');
const { Readable } = require('node:stream');   
const { spawn } = require('node:child_process');   
const { pathToFileURL } = require('node:url'); 





const SCHEME = 'huabu';
try {
  protocol.registerSchemesAsPrivileged([{
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true }
  }]);
} catch (error) {  }











process.env.NODE_PATH = path.join(__dirname, 'node_modules');
Module._initPaths();





process.env.HUABU_APP_ROOT = __dirname;

const ASK_TIMEOUT_MS = 4000;          
const FILE_TIMEOUT_MS = 30000;        
const MAX_FILES = 400;                
const MAX_FILE_BYTES = 16 * 1024 * 1024;











let _flagDirNote = '';   
function flagDir() {
  const root = String(process.env.HUABU_APP_ROOT || '').trim() || __dirname;
  if (!app.isPackaged) { _flagDirNote = '源码运行'; return path.join(root, 'data'); }   
  const beside = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath('exe'));
  const dir = path.join(beside, 'data');                         
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    _flagDirNote = 'exe 旁边可写';
    return dir;
  } catch (error) {
    
    _flagDirNote = '⚠️ exe 旁边写不了（' + ((error && error.code) || '?') + '）→ 退回用户目录';
    return path.join(app.getPath('appData'), 'doubao-canvas-desk');
  }
}
const FLAG_DIR = flagDir();

const LOG_FILE = () => path.join(FLAG_DIR, 'code', 'bootstrap.log');

function log(line) {
  const text = '[' + new Date().toLocaleString('zh-CN') + '] ' + line;
  try {
    const file = LOG_FILE();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, text + '\r\n', 'utf8');
  } catch (error) {  }
  if (!app.isPackaged) console.log('[bootstrap] ' + line);
}


function codeRoot() { return path.join(FLAG_DIR, 'code'); }









function gpuBlankFlag() { return path.join(FLAG_DIR, 'gpu-blank.flag'); }
try {
  if (String(process.env.HUABU_RESET_GPU || '') === '1') {
    fs.rmSync(gpuBlankFlag(), { force: true });
    log('HUABU_RESET_GPU=1 → 清掉白屏标记，重新给硬件加速一次机会');
  }
  
  
  
  
  const _forceSoft = String(process.env.HUABU_NO_GPU || '') === '1';
  const _relaunchSoft = process.argv.indexOf('--disable-gpu') >= 0;
  if (_forceSoft || _relaunchSoft) {
    app.disableHardwareAcceleration();
    log('⚠️ 用软件渲染启动界面（' + (_relaunchSoft ? '白屏保护回退' : 'HUABU_NO_GPU=1') + '）');
  } else {
    /* GPU_EARLY_FORCE（2026-11-15）：main.js 是在 app.whenReady() 后才 require，
       把 commandLine 开关放在那里时 GPU 进程早就完成初始化，所有“强制 GPU”其实无效。
       必须在 bootstrap 的 ready 之前设置，才会传给 Chromium GPU process。 */
    app.commandLine.appendSwitch('ignore-gpu-blocklist');
    app.commandLine.appendSwitch('ignore-gpu-blacklist');
    /* Electron/Chromium 还可能按“曾经让某个域的 3D 上下文崩溃”单独封锁 3D。
       这不是显卡黑名单，ignore-gpu-blocklist 管不到；必须同样在 ready 前解除。
       仅影响 WebGL/WebGPU 的域封锁，不会关闭 GPU 崩溃保护或软件回退。 */
    if (typeof app.disableDomainBlockingFor3DAPIs === 'function') {
      app.disableDomainBlockingFor3DAPIs();
    }
    app.commandLine.appendSwitch('enable-gpu-compositing');
    app.commandLine.appendSwitch('enable-gpu-rasterization');
    app.commandLine.appendSwitch('enable-zero-copy');
    /* 默认 D3D11；排查少数驱动把 D3D11 降级时，可仅本次启动设
       HUABU_GPU_ANGLE=gl 或 HUABU_GPU_ANGLE=d3d11on12。 */
    const _angleBackend = String(process.env.HUABU_GPU_ANGLE || 'd3d11').trim().toLowerCase();
    app.commandLine.appendSwitch('use-gl', 'angle');
    app.commandLine.appendSwitch('use-cmd-decoder', 'passthrough');
    app.commandLine.appendSwitch('use-angle', ['d3d11', 'd3d11on12', 'gl'].indexOf(_angleBackend) >= 0 ? _angleBackend : 'd3d11');
    app.commandLine.appendSwitch('force_high_performance_gpu');
    app.commandLine.appendSwitch('force-gpu-mem-available-mb', '1024');
    app.commandLine.appendSwitch('num-raster-threads', '4');
    app.commandLine.appendSwitch('enable-features', 'CanvasOopRasterization');
    log('GPU：ready 前已强制 ANGLE=' + _angleBackend + ' / 高性能显卡 / 硬件合成');
  }
} catch (error) {  }










function noSandboxFlag() { return path.join(FLAG_DIR, 'no-sandbox.flag'); }

function writeNoSandboxFlag(why) {
  try {
    fs.mkdirSync(path.dirname(noSandboxFlag()), { recursive: true });
    fs.writeFileSync(noSandboxFlag(), JSON.stringify({ at: Date.now(), why: String(why || '') }), 'utf8');
  } catch (error) {
    
    log('⚠️ 标记写不下去（' + ((error && error.message) || error) + '）：不影响这次重启，但下次启动会再崩一次');
  }
}


function noSandboxReason() {
  if (String(process.env.HUABU_NO_SANDBOX || '') === '1') return 'HUABU_NO_SANDBOX=1';

  /* DEFAULT_NO_SANDBOX (2026-11-11): default to skipping the Electron sandbox.
     Measured on 3.5.0 packaged build: without --no-sandbox the MAIN process
     dies at startup with exit code 0x80000003 (STATUS_BREAKPOINT); with
     --no-sandbox every IPC handler, WebView2 host and GPU self-check passes.
     The old fallback (render-process-gone -> write flag -> relaunch) cannot
     help here because the main process itself is gone, so the user just sees
     "double click does nothing".
     To restore the sandboxed launch: set HUABU_RESET_SANDBOX=1 once. */
  if (String(process.env.HUABU_RESET_SANDBOX || '') !== '1') {
    return '默认跳过（不带 --no-sandbox 时主进程启动即崩 0x80000003）';
  }

  let info = null;
  try { info = fs.existsSync(noSandboxFlag()) ? JSON.parse(fs.readFileSync(noSandboxFlag(), 'utf8')) : null; } catch (error) { info = null; }
  if (!info) return null;
  const at = Number(info.at || 0);
  if (Date.now() - at < 30 * 24 * 3600 * 1000)
    return '这台机器上界面进程启动就崩（' + new Date(at).toLocaleString('zh-CN') + '：' + String(info.why || '') + '）';
  try { fs.rmSync(noSandboxFlag(), { force: true }); } catch (error) {  }
  log('跳过沙箱的标记超过 30 天，已作废（这次恢复带沙箱启动）');
  return null;
}

const _startedAt = Date.now();
let _sandboxRetried = false;
const argvHasNoSandbox = () => String(process.argv.join(' ')).indexOf('--no-sandbox') >= 0;









function relaunchWith(extraArgs) {
  const args = process.argv.slice(1).concat(extraArgs);

  const portable = String(process.env.PORTABLE_EXECUTABLE_FILE || '').trim();
  if (portable && fs.existsSync(portable)) {
    try {
      spawn(portable, args, { detached: true, stdio: 'ignore' }).unref();
      log('（便携版）已重新启动外面的 exe：' + portable + ' ' + extraArgs.join(' '));
      return;
    } catch (error) {
      log('⚠️ 重启便携版 exe 失败，退回 app.relaunch：' + ((error && error.message) || error));
    }
  }
  app.relaunch({ args: args });
}

globalThis.__huabuRelaunchWith = relaunchWith;










app.on('web-contents-created', (_event, contents) => {
  try { contents.on('render-process-gone', (_e, details) => onRendererGone(details)); } catch (error) {  }
});

function onRendererGone(details) {
  const reason = String((details && details.reason) || '');
  const code = Number((details && details.exitCode) || 0) >>> 0;
  if (reason !== 'crashed' && reason !== 'abnormal-exit' && reason !== 'integrity-failure' && reason !== 'launch-failed') return;
  log('⚠️ 界面进程没了：原因=' + reason + ' 退出码=0x' + code.toString(16).toUpperCase() + '（' + (details && details.exitCode) + '）');
  if (_sandboxRetried) return;
  
  
  if (Date.now() - _startedAt > 120000) return;
  if (argvHasNoSandbox()) {
    log('⚠️ 已经在跳过沙箱的状态下运行，界面进程还是崩 —— 跟沙箱无关，不再自动重启（请把这台机器的日志发给我们）');
    return;
  }
  _sandboxRetried = true;
  writeNoSandboxFlag('界面进程启动就崩（' + reason + '，退出码 0x' + code.toString(16).toUpperCase() + '）');
  log('→ 判定为「这台机器的沙箱起不来界面」→ 自动带着 --no-sandbox 重启一次（以后每次启动也会自动跳过）');
  try {
    relaunchWith(['--no-sandbox']);
    app.exit(0);
  } catch (error) {
    log('⚠️ 自动跳过沙箱重启失败：' + ((error && error.message) || error));
  }
}

try {
  if (String(process.env.HUABU_RESET_SANDBOX || '') === '1') {
    fs.rmSync(noSandboxFlag(), { force: true });
    log('HUABU_RESET_SANDBOX=1 → 清掉「跳过沙箱」标记，重新给沙箱一次机会');
  }
  const why = noSandboxReason();
  
  /* REAL_NO_SANDBOX_RELAUNCH (2026-11-12)：以前这里写的是
       if (!argvHasNoSandbox()) app.commandLine.appendSwitch('no-sandbox');
     但那句是**假跳过** —— appendSwitch 只对子进程生效，主进程的沙箱在启动那一刻
     就已经定了，所以主进程照样崩 0x80000003，用户看到的是「双击没反应」。
     正确做法是**真的带 --no-sandbox 重新启动一次**（一次瞬间重启，窗口出来就正常）。
     代价：exe 必须用普通权限（asInvoker）—— 管理员权限的窗口收不到资源管理器
     拖过来的文件（Windows UIPI），拖放上传会完全没反应。 */
  if (why && !argvHasNoSandbox()) {
    log('→ 需要带 --no-sandbox 重启（' + why + '）');
    try {
      relaunchWith(['--no-sandbox']);
    } catch (error) {
      log('⚠️ 重启失败：' + ((error && error.message) || error));
    }
    try { app.exit(0); } catch (error) {  }
    process.exit(0);
  }
  
  if (why) {
    log('⚠️ 正在跳过 Electron 沙箱运行（' + why + '）。想恢复：删掉 ' + noSandboxFlag() + '，或用 HUABU_RESET_SANDBOX=1 开一次');
  }
  
  
  log('版本 ' + (app.getVersion ? app.getVersion() : '?') + '；沙箱：' + (why || argvHasNoSandbox() ? '已跳过（--no-sandbox）' : '正常')
    + (why ? '（原因：' + why + '）' : '') + '；数据目录=' + FLAG_DIR + '（' + _flagDirNote + '）');
} catch (error) {  }


function safeName(name) {
  const value = String(name || '').replace(/\\/g, '/').trim();
  if (!value) throw new Error('清单里有空文件名');
  if (value.indexOf('..') >= 0) throw new Error('清单里的文件名带 .. ：' + value);
  if (value[0] === '/' || /^[a-z]:/i.test(value)) throw new Error('清单里是绝对路径：' + value);
  if (value.length > 200) throw new Error('文件名太长：' + value.slice(0, 60));
  return value;
}


function httpGet(url, timeoutMs, redirects) {
  const depth = typeof redirects === 'number' ? redirects : 0;
  return new Promise((resolve, reject) => {
    let target;
    try { target = new URL(url); } catch (error) { reject(new Error('地址不合法：' + url)); return; }
    const mod = target.protocol === 'https:' ? https : http;
    const req = mod.get({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: target.pathname + target.search,
      timeout: timeoutMs,
      headers: { 'User-Agent': 'huabu-bootstrap/1.0' }
    }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (depth >= 3) { reject(new Error('跳转次数过多')); return; }
        const next = new URL(res.headers.location, target).toString();
        httpGet(next, timeoutMs, depth + 1).then(resolve, reject);
        return;
      }
      if (code !== 200) {
        res.resume();
        reject(new Error('HTTP ' + code));
        return;
      }
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_FILE_BYTES) { req.destroy(); reject(new Error('文件超过上限')); return; }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => { req.destroy(new Error('超时')); });
    req.on('error', reject);
  });
}


async function askServer(currentVersion) {
  const override = String(process.env.HUABU_API_BASE || '').trim();   
  let list = [];
  if (override) {
    list = [override];
  } else {
    let endpoints;
    try { endpoints = require('./endpoints.js'); } catch (error) { log('读不到 endpoints.js：' + error.message); return null; }
    list = (endpoints && typeof endpoints.entries === 'function') ? endpoints.entries() : [];
  }
  if (!list.length) { log('没有可用的接口地址，跳过检查'); return null; }
  for (let i = 0; i < list.length; i += 1) {
    const base = String(list[i] || '');
    if (!base) continue;
    const url = base + (base.indexOf('?') >= 0 ? '&' : '?') + 'action=clientcode'
      + (currentVersion ? '&version=' + encodeURIComponent(currentVersion) : '');
    try {
      const buf = await httpGet(url, ASK_TIMEOUT_MS, 0);
      const json = JSON.parse(buf.toString('utf8'));
      if (!json || json.ok !== true) { log('接口回了失败：' + url); continue; }
      return (json.data && typeof json.data === 'object') ? json.data : null;
    } catch (error) {
      log('问服务器失败（' + url + '）：' + error.message);
    }
  }
  return null;
}










const VFS = new Map();          
const modCache = new Map();     


function virtualFile(name) {
  return path.join(app.getPath('temp'), 'huabu-vfs', String(name).split('/').join(path.sep));
}

function normId(id) {
  return String(id || '').replace(/\\/g, '/').replace(/^\.\//, '');
}


function findInVfs(id, fromDir) {
  const raw = String(id || '');
  const base = raw.startsWith('.') ? path.posix.join(fromDir, raw) : raw;
  const tries = [base, base + '.js', base + '.json', path.posix.join(base, 'index.js')];
  for (let i = 0; i < tries.length; i += 1) {
    const name = normId(tries[i]);
    if (VFS.has(name)) return name;
  }
  return '';
}


function memoryRequire(id, fromFile) {
  const raw = String(id || '');
  if (!raw.startsWith('.') && !raw.startsWith('/')) return require(raw);
  const fromDir = path.posix.dirname(normId(fromFile));
  const name = findInVfs(raw, fromDir);
  if (!name) throw new Error('内存代码包里没有 ' + raw + '（被 ' + fromFile + ' 引用）');
  return runModule(name);
}


function runModule(name) {
  const key = normId(name);
  if (modCache.has(key)) return modCache.get(key).exports;
  const buf = VFS.get(key);
  if (!buf) throw new Error('内存里没有这个模块：' + key);
  const filename = virtualFile(key);
  const dirname = path.dirname(filename);
  const mod = { exports: {}, filename: filename, loaded: false };
  modCache.set(key, mod);
  if (key.slice(-5) === '.json') {
    mod.exports = JSON.parse(buf.toString('utf8'));
    mod.loaded = true;
    return mod.exports;
  }
  const script = new vm.Script(Module.wrap(buf.toString('utf8')), { filename: filename, displayErrors: true });
  const fn = script.runInThisContext();
  fn.call(mod.exports, mod.exports, function (id) { return memoryRequire(id, key); }, mod, filename, dirname);
  mod.loaded = true;
  return mod.exports;
}

const MIME = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  ico: 'image/x-icon',
  woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8',
  /* ═══ MIME_MEDIA_FIX（2026-11-20，用户报「视频节点黑屏、截不了首尾帧」）═══
     原来这张表里**一个视频/音频类型都没有** —— 所有 .mp4 都返回 application/octet-stream，
     Chromium 只能靠内容嗅探猜它是不是视频：猜对了能播（之前「大多数时候能播」就是这个原因），
     猜错了 <video> 直接黑屏、duration=0、currentTime 不动 → 首帧/末帧也抽不出来。
     实测证据：fetch("huabu://local/xxx.mp4") → status 200 / len 1618352 / type application/octet-stream。
     这里补齐媒体类型，浏览器就不用猜了。 */
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  avif: 'image/avif',
  bmp: 'image/bmp',
  webmanifest: 'application/manifest+json'
};






function localRoots() {
  /* ═══ AUTO_SUBDIR_FIX（2026-11-20，用户要求「不管什么目录都应该能正常」）═══
     前两版的毛病：
       ① 枚举白名单（data/outputs/uploads/previews/ck-archive…）
          → data/ 下实际有 16 个子目录，漏掉的 10 个全 403
       ② 改成只留单根 DATA_DIR
          → huabu://local/xxx.mp4 只找 data/xxx.mp4，
            可实际文件在 data/uploads/xxx.mp4 → 反而全 404（退步）
     正确做法：**主根 + 自动扫描它下面所有一级子目录**。
       不加任何白名单，data/ 下新增什么目录都自动能访问；
       huabu://local/a.mp4 和 huabu://local/uploads/a.mp4 两种写法都能命中。
     越权保护不靠这张表 —— localFileOf() 里已经做了：
       拒绝 .. 和 . 段、path.relative 校验不越界、只允许真实存在的文件。 */
  const roots = [];
  const _push = d => { try { if (d) { const r = path.resolve(d); if (roots.indexOf(r) < 0) roots.push(r); } } catch (e) { } };

  /* ① 主根（和 main.js 的 resolveDataDir() 同一套规则） */
  let mainRoot = '';
  try {
    if (!app.isPackaged) {
      mainRoot = path.join(__dirname, 'data');
    } else {
      const _exeDir = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath('exe'));
      mainRoot = path.join(_exeDir, 'data');
    }
  } catch (e) { }
  _push(mainRoot);

  /* ② 自动扫描主根下的一级子目录（不加白名单：以后新增目录自动生效） */
  try {
    if (mainRoot && fs.existsSync(mainRoot)) {
      for (const ent of fs.readdirSync(mainRoot, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        _push(path.join(mainRoot, ent.name));
      }
    }
  } catch (e) { }

  /* ③ 兜底：旧版本把数据写在 AppData 的情况 */
  try {
    const legacy = path.join(app.getPath('appData'), 'doubao-canvas-desk');
    _push(legacy);
    if (fs.existsSync(legacy)) {
      for (const ent of fs.readdirSync(legacy, { withFileTypes: true })) {
        if (ent.isDirectory()) _push(path.join(legacy, ent.name));
      }
    }
  } catch (e) { }

  return roots;
}


function localFileOf(u) {
  let rel = '';
  try { rel = decodeURIComponent(u.pathname || ''); } catch { return ''; }
  rel = rel.replace(/^\/+/, '');
  if (!rel) return '';
  const segs = rel.split('/');
  if (segs.some((s) => s === '..' || s === '.')) return '';
  for (const root of localRoots()) {
    const full = path.resolve(path.join(root, segs.join(path.sep)));
    const back = path.relative(path.resolve(root), full);
    if (!back || back.startsWith('..') || path.isAbsolute(back)) continue;
    try { if (fs.statSync(full).isFile()) return full; } catch {  }
  }
  return '';
}


function serveFromVfs(request) {
  try {
    const url = new URL(request.url);

    
    
    
    if (String(url.host || '').toLowerCase() === 'local') {
      const file = localFileOf(url);
      if (!file) return new Response('forbidden', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
      const ext = String(file).split('.').pop().toLowerCase();
      const type = MIME[ext] || 'application/octet-stream';
      const size = fs.statSync(file).size;

      /* ═══ THUMB_BY_QUERY（2026-11-19，解决「媒体节点多了非常卡」）═══
         背景（实测）：画布节点卡片和参考图小格子直接 <img src="huabu://local/xxx.png">，
         拿到的是**原图**（一张 1536x1024 png 有 2.8MB，解码后约 6MB 位图），
         17 张就是一百多 MB 常驻内存；而它们实际只显示几十像素。
         这里给协议加一个尺寸参数：huabu://local/xxx.png?w=240
           · 带 w 且原图更宽 → 用 nativeImage 缩到 w 再返回（几十 KB）
           · 不带 w → 原样返回原图（点击看大图、下载、上传接口都走这条，不受影响）
         只在 local 分支生效，VFS 内的业务代码不受影响。 */
      const _thumbW = Number(url.searchParams.get('w') || 0);
      if (_thumbW > 0 && _thumbW <= 4096 && /^image\//.test(String(MIME[ext] || ''))) {
        try {
          const _ni = nativeImage.createFromPath(file);
          if (!_ni.isEmpty()) {
            const _sz = _ni.getSize();
            if (_sz.width > _thumbW) {
              const _small = _ni.resize({ width: _thumbW, quality: 'good' });
              const _isPng = /png$/i.test(ext);
              const _buf = _isPng ? _small.toPNG() : _small.toJPEG(82);
              return new Response(_buf, {
                status: 200,
                headers: { 'content-type': _isPng ? 'image/png' : 'image/jpeg', 'content-length': String(_buf.length), 'cache-control': 'public, max-age=600' }
              });
            }
          }
        } catch (_eThumb) { /* 缩略失败就走原图，不能让图挂掉 */ }
      }

      
      
      const rangeHeader = typeof request.headers.get === 'function' ? request.headers.get('range') : '';
      const m = rangeHeader ? /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim()) : null;
      if (m) {
        let start = m[1] === '' ? 0 : parseInt(m[1], 10);
        let end = m[2] === '' ? size - 1 : parseInt(m[2], 10);
        if (!Number.isFinite(start) || start < 0) start = 0;
        if (!Number.isFinite(end) || end >= size) end = size - 1;
        if (start > end) return new Response('range not satisfiable', { status: 416, headers: { 'content-range': 'bytes */' + size } });
        const stream = fs.createReadStream(file, { start: start, end: end });
        return new Response(Readable.toWeb(stream), {
          status: 206,
          headers: {
            'content-type': type,
            'content-length': String(end - start + 1),
            'content-range': 'bytes ' + start + '-' + end + '/' + size,
            'accept-ranges': 'bytes',
            'cache-control': 'no-store'
          }
        });
      }

      return new Response(Readable.toWeb(fs.createReadStream(file)), {
        status: 200,
        headers: { 'content-type': type, 'content-length': String(size), 'accept-ranges': 'bytes', 'cache-control': 'no-store' }
      });
    }

    
    let name = normId(decodeURIComponent(url.pathname || '/')).replace(/^\/+/, '');
    if (!name) name = 'index.html';
    let hit = VFS.has(name) ? name : findInVfs(name, '.');
    if (!hit && VFS.has('index.html')) hit = 'index.html';       
    if (!hit) return new Response('not found: ' + name, { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    const ext = String(hit).split('.').pop().toLowerCase();
    return new Response(VFS.get(hit), { headers: { 'content-type': MIME[ext] || 'application/octet-stream' } });
  } catch (error) {
    return new Response('bad request: ' + (error && error.message), { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
}




function unpackKey(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    const buf = Buffer.from(text, 'base64');
    return buf.length === 32 ? buf : null;
  } catch (error) { return null; }
}

function decryptFile(buf, key, label) {
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
}





async function fetchCipher(info) {
  const manifestUrl = String(info.manifest || '');
  const manifestBuf = await httpGet(manifestUrl, FILE_TIMEOUT_MS, 0);
  const manifest = JSON.parse(manifestBuf.toString('utf8'));
  const files = Array.isArray(manifest && manifest.files) ? manifest.files : [];
  if (!files.length) throw new Error('清单里没有文件');
  if (files.length > MAX_FILES) throw new Error('清单里文件太多：' + files.length);

  const baseDir = manifestUrl.replace(/[^/]*$/, '');
  const prefix = String(manifest.base || '');
  const names = files.map(function (entry) { return safeName((entry || {}).name); });
  const blobs = new Map();                 

  
  const CONCURRENCY = 4;
  let cursor = 0;
  const workers = [];
  for (let i = 0; i < Math.min(CONCURRENCY, files.length); i += 1) {
    workers.push((async function () {
      while (cursor < files.length) {
        const index = cursor;
        cursor += 1;
        const entry = files[index] || {};
        const name = names[index];
        const buf = await httpGet(baseDir + prefix + name, FILE_TIMEOUT_MS, 0);
        if (entry.sha256) {
          const got = crypto.createHash('sha256').update(buf).digest('hex');
          if (got !== String(entry.sha256).toLowerCase()) throw new Error(name + ' 校验不过');
        }
        blobs.set(normId(name), buf);
      }
    })());
  }
  await Promise.all(workers);
  log('代码包已下载到内存：v' + String(info.version || '') + '（' + files.length + ' 个文件，磁盘上没落任何东西）');
  return { manifest: manifest, blobs: blobs };
}


function fillVfs(manifest, blobs, keyRaw) {
  
  const key = unpackKey((manifest && manifest.key) || keyRaw || '');
  const files = Array.isArray(manifest && manifest.files) ? manifest.files : [];
  VFS.clear();
  modCache.clear();
  let done = 0;
  for (let i = 0; i < files.length; i += 1) {
    const entry = files[i] || {};
    const name = normId(safeName(entry.name));
    const raw = blobs.get(name);
    if (!raw) throw new Error('内存里没有这个文件：' + name);
    let buf = raw;
    if (key) {
      try { buf = decryptFile(buf, key, name); }
      catch (error) { throw new Error(name + ' 解密失败（密钥不对？）'); }
    }
    VFS.set(name, buf);
    done += 1;
  }
  if (!VFS.has('main.js')) throw new Error('代码包里没有 main.js');
  log('已装进内存：' + done + ' 个文件（' + (key ? '已解密' : '明文') + '）');
  return done;
}


function fatal(stage, error) {
  const detail = (error && error.message) ? error.message : String(error || '未知错误');
  log('启动失败@' + stage + '：' + ((error && error.stack) || detail));
  try {
    dialog.showErrorBox('无法启动',
      '程序没能启动（' + stage + '）。\n\n'
      + '原因：' + detail + '\n\n'
      + '把这份日志发给客服能帮我们定位：\n'
      + LOG_FILE());
  } catch (e) {  }
  app.exit(1);
}









function setUpLocalRuntime() {
  protocol.handle(SCHEME, serveFromVfs);
  process.env.HUABU_PRELOAD = path.join(__dirname, 'preload.js');   
  
  
  
  
  
  process.env.HUABU_PAGE_URL = pathToFileURL(path.join(__dirname, 'index.html')).href;
  
  process.env.HUABU_LICENSE_CONFIG = path.join(__dirname, 'license-config.json');
}

app.whenReady().then(async () => {
  
  
  
  
  
  
  
  
  const allowRemote = String(process.env.HUABU_CODE_REMOTE || '') === '1';

  if (!allowRemote) {
    try {
      setUpLocalRuntime();
      require(path.join(__dirname, 'main.js'));
      log('已随包运行 main.js（业务代码在安装包里，不联网取代码）');
    } catch (error) {
      fatal('随包运行', error);
    }
    return;
  }

  log('⚠️ HUABU_CODE_REMOTE=1 → 走服务器下发模式（仅排查用）');

  
  let info = null;
  try {
    info = await askServer('');
  } catch (error) {
    fatal('连接服务器', error);
    return;
  }
  if (!info || !info.manifest) {
    fatal('取代码包信息', new Error('接口没返回代码包信息（服务器上是不是还没放 code/manifest.json？）'));
    return;
  }

  let pack = null;
  try {
    log('服务器代码包 v' + info.version + '（模式 ' + (info.mode || '?') + '）');
    pack = await fetchCipher(info);
  } catch (error) {
    fatal('下载代码包', error);
    return;
  }

  try {
    fillVfs(pack.manifest, pack.blobs, info.key);
  } catch (error) {
    fatal('解密代码包', error);
    return;
  }
  pack.blobs.clear();          

  try {
    setUpLocalRuntime();
    runModule('main.js');
    log('已从内存加载 main.js（' + VFS.size + ' 个文件在内存，页面用包内 index.html）');
  } catch (error) {
    fatal('执行代码', error);
  }
});
