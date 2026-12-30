'use strict';
/**
 * preload.js —— 渲染进程白名单
 * · invoke：main.js 注册的 92 个通道全暴露
 * · 事件：main.js 推送的 8 个通道 + 通用订阅名（调错也不崩）
 * · dola 别名 / 文件真实路径
 */
const { contextBridge, ipcRenderer, webUtils } = require('electron');

function call(channel, arg) {
  try {
    const p = arg === undefined ? ipcRenderer.invoke(channel) : ipcRenderer.invoke(channel, arg);
    return p && typeof p.catch === 'function' ? p.catch(() => null) : p;
  } catch (e) {
    return Promise.resolve(null);
  }
}

/* ON_NO_RETURN：contextBridge 不能把函数传回渲染进程，
   所以 on() 只注册、不返回取消函数（返回 undefined） */
function on(channel, cb) {
  if (typeof cb !== 'function') return;
  const h = (_e, payload) => { try { cb(payload); } catch (err) { } };
  try { ipcRenderer.on(channel, h); } catch (e) { }
  return undefined;
}

const NOOP_SUB = () => undefined;  /* ON_NO_RETURN */

const api = {};

/* accounts */
api["ck"] = {
  exportAll: (arg) => call("ck:exportAll", arg),
  importAll: () => call("ck:importAll")
};
api["accounts"] = {
  add: (arg) => call("accounts:add", arg),
  list: (arg) => call("accounts:list", arg),
  login: (arg) => call("accounts:login", arg),
  open: (arg) => call("accounts:open", arg),
  remove: (arg) => call("accounts:remove", arg),
  update: (arg) => call("accounts:update", arg),
};

/* agent（一键成片助手 · 独立 LLM 配置） */
api["agent"] = {
  llmGet: (arg) => call("agent:llm:get", arg),
  modelsProviders: () => call("agent:models:providers"),
  modelsList: (arg) => call("agent:models:list", arg),
  llmSet: (arg) => call("agent:llm:set", arg),
  llm: (arg) => call("agent:llm", arg),
  llmStream: (arg) => call("agent:llm:stream", arg),
  /* 流式增量：注册一次即可，返回取消函数 */
  onDelta: (cb) => {
    if (typeof cb !== "function") return () => undefined;
    const h = (_e, payload) => { try { cb(payload); } catch (err) { } };
    ipcRenderer.on("agent:llm:delta", h);
    return () => { try { ipcRenderer.removeListener("agent:llm:delta", h); } catch (err) { } };
  },
  skillsList: (arg) => call("agent:skills:list", arg),
  skillsSave: (arg) => call("agent:skills:save", arg),
  skillsRemove: (arg) => call("agent:skills:remove", arg),
  skillsRead: (arg) => call("agent:skills:read", arg),
  skillsImport: (arg) => call("agent:skills:import", arg),
  skillsImportDir: (arg) => call("agent:skills:importDir", arg),
  skillsImportAny: (arg) => call("agent:skills:importAny", arg),
  pickSkillAny: () => call("agent:skills:pickAny"),
  pickSkillFiles: () => call("agent:skills:pickFiles"),
  pickSkillFolder: () => call("agent:skills:pickFolder"),
  fsRoots: () => call("agent:fs:roots"),
  attachPick: () => call("agent:attach:pick"),
  fourkCfg: () => call("fourk:cfg"),
  fourkCfgSet: (arg) => call("fourk:cfg:set", arg),
  fourkRun: (arg) => call("fourk:run", arg),
  onFourkProgress: (fn) => on("fourk:progress", fn),
  gptwebOpen: () => call("agent:gptweb:open"),
  gptwebStatus: () => call("agent:gptweb:status"),
  gptwebProbe: () => call("agent:gptweb:probe"),
  gptwebChat: (arg) => call("agent:gptweb:chat", arg),
  attachLoad: (arg) => call("agent:attach:load", arg),
  fsAddRoot: (arg) => call("agent:fs:addRoot", arg),
  fsRemoveRoot: (arg) => call("agent:fs:removeRoot", arg),
  fsPickRoot: () => call("agent:fs:pickRoot"),
  fsSkills: () => call("agent:fs:skills"),
  fsRead: (arg) => call("agent:fs:read", arg),
  fsSkill: (arg) => call("agent:fs:skill", arg),
  fsListDir: (arg) => call("agent:fs:listDir", arg),
  pickSkillDir: () => call("agent:skills:pickDir"),
  skillsRecheck: (arg) => call("agent:skills:recheck", arg),
  pickSkillFile: () => call("agent:skills:pickFile"),
  log: (arg) => call("agent:log", arg),
};

/* api-access */
api["api-access"] = {
  details: (arg) => call("api-access:details", arg),
  estimate: (arg) => call("api-access:estimate", arg),
  get: (arg) => call("api-access:get", arg),
  models: (arg) => call("api-access:models", arg),
  remove: (arg) => call("api-access:remove", arg),
  save: (arg) => call("api-access:save", arg),
};

/* app */
api["fourk"] = {
  cfg: () => call("fourk:cfg"),
  set: (arg) => call("fourk:cfg:set", arg),
  run: (arg) => call("fourk:run", arg),
  onProgress: (fn) => on("fourk:progress", fn),
  onDone: (fn) => on("fourk:done", fn)
};
api["app"] = {
  version: (arg) => call("app:version", arg),
};

/* auth */
api["auth"] = {
  captcha: (arg) => call("auth:captcha", arg),
  captchaCheck: (arg) => call("auth:captchaCheck", arg),
  config: (arg) => call("auth:config", arg),
  current: (arg) => call("auth:current", arg),
  deviceLookup: (arg) => call("auth:deviceLookup", arg),
  deviceUnbind: (arg) => call("auth:deviceUnbind", arg),
  logout: (arg) => call("auth:logout", arg),
  sendCode: (arg) => call("auth:sendCode", arg),
  setPassword: (arg) => call("auth:setPassword", arg),
  verify: (arg) => call("auth:verify", arg),
};

/* canvas */
api["canvas"] = {
  cancel: (arg) => call("canvas:cancel", arg),
  captureFp: (arg) => call("canvas:captureFp", arg),
  captureFpHidden: (arg) => call("canvas:captureFpHidden", arg),
  getFp: (arg) => call("canvas:getFp", arg),
  getStatus: (arg) => call("canvas:getStatus", arg),
  grabFrame: (arg) => call("canvas:grabFrame", arg),
  getOutput: (arg) => call("canvas:getOutput", arg),
  guestSubmit: (arg) => call("canvas:guestSubmit", arg),
  retryRaw: (arg) => call("canvas:retryRaw", arg),
  run: (arg) => call("canvas:run", arg),
};

/* canvases */
api["canvases"] = {
  create: (arg) => call("canvases:create", arg),
  list: (arg) => call("canvases:list", arg),
  load: (arg) => call("canvases:load", arg),
  remove: (arg) => call("canvases:remove", arg),
  rename: (arg) => call("canvases:rename", arg),
  save: (arg) => call("canvases:save", arg),
};

/* cloud */
api["cloud"] = {
  bitifulProbe: (arg) => call("cloud:bitifulProbe", arg),
  diagnose: (arg) => call("cloud:diagnose", arg),
  enabled: (arg) => call("cloud:enabled", arg),
  get: (arg) => call("cloud:get", arg),
  makePublic: (arg) => call("cloud:makePublic", arg),
  migrateAssets: (arg) => call("cloud:migrateAssets", arg),
  providers: (arg) => call("cloud:providers", arg),
  qnCheck: (arg) => call("cloud:qnCheck", arg),
  repairAcl: (arg) => call("cloud:repairAcl", arg),
  save: (arg) => call("cloud:save", arg),
  test: (arg) => call("cloud:test", arg),
  upload: (arg) => call("cloud:upload", arg),
};

/* dewm */
api["dewm"] = {
  parse: (arg) => call("dewm:parse", arg),
};

/* diag */
api["diag"] = {
  gpu: (arg) => call("diag:gpu", arg),
};

/* dola */
api["dola"] = {
  "login-browser": (arg) => call("dola:login-browser", arg),
  "login-cancel": (arg) => call("dola:login-cancel", arg),
  "login-ck": (arg) => call("dola:login-ck", arg),
  "login-ck-pool": (arg) => call("dola:login-ck-pool", arg),
  pickCkFile: (arg) => call("dola:pickCkFile", arg),
  relogin: (arg) => call("dola:relogin", arg),
  verify: (arg) => call("dola:verify", arg),
};

/* license */
api["license"] = {
  checkUpdate: (arg) => call("license:checkUpdate", arg),
  createOrder: (arg) => call("license:createOrder", arg),
  invitees: (arg) => call("license:invitees", arg),
  machineId: (arg) => call("license:machineId", arg),
  openUrl: (arg) => call("license:openUrl", arg),
  orderStatus: (arg) => call("license:orderStatus", arg),
  pickQr: (arg) => call("license:pickQr", arg),
  plans: (arg) => call("license:plans", arg),
  qr: (arg) => call("license:qr", arg),
  refresh: (arg) => call("license:refresh", arg),
  status: (arg) => call("license:status", arg),
  wallet: (arg) => call("license:wallet", arg),
  walletLog: (arg) => call("license:walletLog", arg),
  withdraw: (arg) => call("license:withdraw", arg),
  withdrawList: (arg) => call("license:withdrawList", arg),
};

/* media */
/* VIDEO_PREVIEW（2026-11-19）：卡片视频改用 360p 预览版，点开还是原版。
   main.js 里对应 ipcMain.handle("video:preview")。 */
api["video"] = {
  preview: (arg) => call("video:preview", arg),
};

api["media"] = {
  addFiles: (arg) => call("media:addFiles", arg),
  clean: (arg) => call("media:clean", arg),
  pickLocal: (arg) => call("media:pickLocal", arg),
  reveal: (arg) => call("media:reveal", arg),
  saveAs: (arg) => call("media:saveAs", arg),
  saveFrameImage: (arg) => call("media:saveFrameImage", arg),
  saveMany: (arg) => call("media:saveMany", arg),
  saveStageImage: (arg) => call("media:saveStageImage", arg),
  stats: (arg) => call("media:stats", arg),
};

/* proxy */
api["proxy"] = {
  bridgeStats: (arg) => call("proxy:bridgeStats", arg),
  get: (arg) => call("proxy:get", arg),
  save: (arg) => call("proxy:save", arg),
};

/* settings */
api["settings"] = {
  chooseDownloadDir: (arg) => call("settings:chooseDownloadDir", arg),
  get: (arg) => call("settings:get", arg),
  openDownloadDir: (arg) => call("settings:openDownloadDir", arg),
  set: (arg) => call("settings:set", arg),
};

/* shell */
api["shell"] = {
  openExternal: (arg) => call("shell:openExternal", arg),
};

/* update */
api["update"] = {
  check: (arg) => call("update:check", arg),
  download: (arg) => call("update:download", arg),
  install: (arg) => call("update:install", arg),
};

/* ── 事件通道（main.js 真实推送的 8 个）── */
api["accounts"] = api["accounts"] || {};
api["accounts"].changed = (cb) => on("accounts:changed", cb);
api["canvas"] = api["canvas"] || {};
api["canvas"].result = (cb) => on("canvas:result", cb);
api["dola"] = api["dola"] || {};
api["dola"].progress = (cb) => on("dola:login-progress", cb);
api["license"] = api["license"] || {};
api["license"].changed = (cb) => on("license:changed", cb);
api["license"].kicked = (cb) => on("license:kicked", cb);
api["media"] = api["media"] || {};
api["media"].cleaned = (cb) => on("media:cleaned", cb);
api["session"] = api["session"] || {};
api["session"].ownerChanged = (cb) => on("owner:changed", cb);
api["update"] = api["update"] || {};
api["update"].progress = (cb) => on("update:progress", cb);

/* ── 通用订阅兜底：任何 ns 上叫这些名字的方法都存在，调错也不崩 ── */
const __NS_LIST = ["accounts","api-access","app","auth","canvas","canvases","cloud","dewm","diag","dola","license","media","proxy","session","settings","shell","update"];
__NS_LIST.forEach(function (ns) {
  api[ns] = api[ns] || {};
  /* REAL_SUB_WIRE：onXxx 真正注册 ipcRenderer 监听（原来是空函数 → 事件收不到） */
  /* 通道名约定：on + Xxx  →  ${ns}:${xxx}  例：license.onChanged → license:changed */
  ["onChanged","onResult","onProgress","onKicked","onCleaned","onOwnerChanged","onUpdate","onLoginProgress"].forEach(function (name) {
    if (typeof api[ns][name] === 'function') return;
    var evt = name.slice(2);                                   // Changed / Result / …
    var ch = ns + ':' + evt.charAt(0).toLowerCase() + evt.slice(1);   // license:changed
    api[ns][name] = function (cb) {
      if (typeof cb !== 'function') return;
      var h = function (_e, payload) {
        try { cb(payload); } catch (err) { try { console.error('[preload] ' + ch + ' 回调出错', err); } catch (e2) { } }
      };
      try { ipcRenderer.on(ch, h); } catch (e) { }
      return undefined;   // contextBridge 不能返回函数
    };
  });
  if (typeof api[ns].on !== 'function') {
    api[ns].on = function (event, cb) { return on(ns + ':' + event, cb); };
  }
});

/* ── dola 别名（前端叫法 ≠ 通道名）── */
api.dola.loginBrowser = (arg) => call('dola:login-browser', arg);
api.dola.cancelBrowser = (arg) => call('dola:login-cancel', arg);
api.dola.loginCkPool = (arg) => call('dola:login-ck-pool', arg);

/* ── 文件真实路径（Electron 32+ 用 webUtils）── */
api.media.pathForFile = (file) => {
  try { return webUtils.getPathForFile(file) || ''; } catch (e) { return ''; }
};

/* ── 兼容占位 ── */
/* REAL_CHECKUPDATE_PRELOAD：原来这里用 app:version 伪造了一个「永远没有更新」的返回值，
     把上面真正的 license:checkUpdate 覆盖掉了。现在恢复成真调用。 */
api.license.checkUpdate = (arg) => call('license:checkUpdate', arg);
api.license.qrImage = (arg) => call('license:qr', arg);
api.auth.machineId = () => call('license:machineId');

api.platform = process.platform;

contextBridge.exposeInMainWorld('doubaoDesk', api);
