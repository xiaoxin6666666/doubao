'use strict';
/**
 * 【最最新方法 · 独立模块】
 *
 * 用「游客链路」提交画布生成（登录账号也能用，实测 code=0）。
 * 完全独立，不碰 doubao-canvas.js / canvas-concurrent.js 的现有逻辑。
 *
 * 实测结论（2026-11-11）：
 *   · query 可以极简（不要 device_id/web_id/tea_uuid/web_tab_id/use-olympus-account）
 *   · body 可省 callback_args / workspace_version / canvas_context
 *   · canvas_workspace_id 传字符串、conversation_id（tool/exec 里）传数字、doc/get 里传字符串
 *   · 参考图字段还没破（暂不支持 attachments）
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');
const crypto = require('crypto');

/* GUEST_LOG_FILE（2026-11-13）：这份 main.js 没有把 console.log 写进文件的功能，
   guest 链路出问题时完全看不到任何证据。这里单独开一份：
     data\logs\guest-protocol.log
   关键步骤（配置/指纹/上传/建画布/提交/轮询）都写一行。 */
function gLog(msg) {
  /* LOG_OFF_GP（2026-11-13，用户要求）：默认不写日志，HUABU_LOG=1 才写 */
  if (String(process.env.HUABU_LOG || '') !== '1') return;
    /* PidTag：查「日志是不是被多个进程写的」 */
  const line = '[pid' + process.pid + '][' + new Date().toLocaleString('zh-CN') + '] ' + String(msg);
  try { console.log('[guest] ' + msg); } catch (e) { }   /* 不能写 gLog —— 会无限递归自己 */
  try {
    const _fs = require('node:fs');
    const _path = require('node:path');
    const _dir = _path.join(process.cwd(), 'data', 'logs');
    try { _fs.mkdirSync(_dir, { recursive: true }); } catch (e0) { }
    _fs.appendFileSync(_path.join(_dir, 'guest-protocol.log'), line + '\r\n', 'utf8');
  } catch (e) { }
}

/* GUEST_CFG_FROM_DLL：伪装参数的唯一来源 —— 全部来自 native/secret.node 的 getGuestCfg()。
 *
 * 为什么：q（极简 query）、tosQ、模型/图片的 wire 名，这几样是「抓包才知道」的东西。
 * 以前明文写在这个文件里，谁解开 asar 就能照抄去自己刷豆包。
 * 现在搬进 DLL（掩码存放），JS 侧只留一个空壳：
 *   ① main.js 调 run()/submit() 之前先 setGuestCfg(secret.getGuestCfg())
 *   ② 这里所有请求参数都从 _guestCfg 取
 *   ③ 拿不到配置就直接抛错，**不设兜底值** —— 改 JS 删掉这段也没用，
 *      因为正确的 q 和 wire 名只有 DLL 里有。
 */
let _guestCfg = null;

/** 由 main.js 注入（参数是 secret.node 的 getGuestCfg() 原文） */
function setGuestCfg(raw) {
  if (raw && typeof raw === 'object') { _guestCfg = raw; return true; }
  try {
    _guestCfg = JSON.parse(String(raw || ''));
    return !!_guestCfg;
  } catch (e) {
    _guestCfg = null;
    return false;
  }
}

/** 取配置；没注入就抛错（不许默默用错的参数去请求） */
function cfg(name) {
  if (!_guestCfg) throw new Error('guest 配置未注入（secret.getGuestCfg 没拿到），无法拼请求');
  const v = _guestCfg[name];
  if (v === undefined || v === null) throw new Error('guest 配置缺字段：' + name);
  return v;
}

/* GUEST_ATTACH_CACHE（2026-11-14）：同一张图只在**同一个游客身份**内复用。
   TOS URI 是用当前游客 Cookie 申请并提交的，不能只按文件路径做全局缓存：
   新抓到的游客身份若复用上一个身份的 URI，会变成「身份 A 上传、身份 B 提交」。
   key = 当前最终 Cookie 的 SHA-256 + 本地绝对路径；Cookie 本身不落日志。 */
const _guestUploadCache = {};
let run_trace_n = 0;

function guestIdentityCacheKey(cookieStr) {
  return crypto.createHash('sha256').update(String(cookieStr || ''), 'utf8').digest('hex');
}

/* GUEST_UA_SYNC（2026-11-16，抓包对比）：页面用的是 Chrome/157 + Edg/157，
   我们原来写死 Chrome/140 —— UA 和 device_id/web_id 是同一次会话里的，
   版本对不上可能被风控判掉（表现为 tool/exec 返回 200 空 body 但状态不动）。 */
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36 Edg/157.0.0.0';

// 极简 query（实测可用）—— 默认值在 DLL 里（cfg('q')）。
// 每个游客任务都由隐藏的 WebView2 窗口抓取本窗口真实的版本/设备查询参数；
// 这里只接受白名单字段，且只覆盖本次调用的 query，绝不写成模块级状态，避免并发任务串身份。
const GUEST_QUERY_KEYS = [
  'version_code', 'language', 'device_platform', 'doubao_device_platform',
  'aid', 'real_aid', 'pkg_type', 'device_id', 'pc_version', 'doubao_pc_version',
  'web_id', 'tea_uuid', 'region', 'sys_region', 'samantha_web', 'web_platform',
  'use-olympus-account', 'web_tab_id'
];

function queryWithRuntime(baseQuery, runtimeQuery) {
  const p = new URLSearchParams(String(baseQuery || ''));
  if (runtimeQuery && typeof runtimeQuery === 'object') {
    GUEST_QUERY_KEYS.forEach(function (k) {
      const v = runtimeQuery[k];
      if (v !== undefined && v !== null && String(v)) p.set(k, String(v));
    });
  }
  return p.toString();
}

function guestQuery(runtimeQuery) { return queryWithRuntime(cfg('q'), runtimeQuery); }

function httpPost(host, pathStr, headers, bodyBuf) {
  return new Promise(resolve => {
    const r = https.request({
      host, path: pathStr, method: 'POST', headers, timeout: 30000
    }, resp => {
      const chunks = [];
      resp.on('data', c => chunks.push(c));
      resp.on('end', () => {
        let d = Buffer.concat(chunks);
        try { if (resp.headers['content-encoding'] === 'gzip') d = zlib.gunzipSync(d); } catch (e) { }
        resolve({ status: resp.statusCode, body: d.toString('utf8'), headers: resp.headers });
      });
    });
    r.on('error', e => resolve({ status: 0, body: 'ERR ' + e.message, headers: {} }));
    r.on('timeout', () => { r.destroy(); resolve({ status: 0, body: 'TIMEOUT', headers: {} }); });
    if (bodyBuf) r.write(bodyBuf);
    r.end();
  });
}

/**
 * 读账号 cookie（ck-archive）
 * @param {string} userDataDir  Electron 的 userData 目录
 * @param {string} accountId
 * @returns {string} cookie 串
 */
/**
 * 白名单：只保留这些纯设备字段
 * （实测：剥掉所有登录标识 + 加密信息后，服务器当游客，登录账号也能正常出片）
 */
/* GUEST_KEEP_MSTOKEN（2026-11-16）：补 msToken 等风控字段，见 main.js 同名注释 */
const GUEST_WHITELIST = /^(ttwid|s_v_web_id|gd_random|i18next|dbx-web-theme|odin_tt|n_mh|hook_slardar_session_id|biz_trace_id|flow_user_country|passport_csrf_token|passport_csrf_token_default|msToken|ms_token|tt_scid|sid_tt|sid_guard|uid_tt|sessionid|sessionid_ss)$/i;

/**
 * 空 cookie 访问豆包首页 → 服务端下发新的 ttwid（全新游客身份）
 * @returns {Promise<string>} 新 ttwid，失败返回 ''
 */
function freshTtwid() {
  return new Promise(resolve => {
    const r = https.request({
      host: 'www.doubao.com', path: '/chat/', method: 'GET',
      headers: { 'User-Agent': UA, 'Accept': 'text/html', 'Accept-Encoding': 'gzip' },
      timeout: 20000
    }, resp => {
      const chunks = [];
      resp.on('data', c => chunks.push(c));
      resp.on('end', () => {
        let found = '';
        (resp.headers['set-cookie'] || []).forEach(sc => {
          if (sc.indexOf('ttwid=') === 0) found = sc.split(';')[0].slice(6);
        });
        resolve(found);
      });
    });
    r.on('error', () => resolve(''));
    r.on('timeout', () => { r.destroy(); resolve(''); });
    r.end();
  });
}

/**
 * 读隐藏窗口抓的设备指纹模板（优先用它，完全不需要账号）
 * @param {string} userDataDir
 * @returns {{ttwid,s_v_web_id,...}|null}
 */
function readFpTemplate(userDataDir) {
  const p = path.join(userDataDir, 'fp-template.json');
  if (!fs.existsSync(p)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (!j || !j.cookies || !j.cookies['s_v_web_id']) return null;
    return j.cookies;
  } catch (e) {
    return null;
  }
}

/**
 * 读指纹模板（单套；用完由主进程删掉，下次提交前自动再抓）
 */
function readFpPool(userDataDir) {
  const single = readFpTemplate(userDataDir);
  return single ? { cookies: single, index: 0, total: 1 } : null;
}

/**
 * 读账号 cookie。
 * @param {string} userDataDir
 * @param {string} accountId
 * @param {boolean} asGuest  true=剥成游客（默认，实测可用）；false=用原始登录态
 * @returns {{cookie: string, loggedIn: boolean, kept: number, dropped: number}}
 */
function readAccountCookie(userDataDir, accountId, asGuest) {
  const p = path.join(userDataDir, 'ck-archive', 'doubao-' + accountId + '.json');
  if (!fs.existsSync(p)) return { cookie: '', loggedIn: false, kept: 0, dropped: 0 };
  try {
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    const cs = Array.isArray(j.cookies) ? j.cookies : [];
    const orig = cs.map(c => c.name + '=' + c.value).join('; ');
    const loggedIn = orig.indexOf('sessionid') >= 0;

    if (asGuest === false) {
      // 用原始登录态
      return { cookie: orig, loggedIn, kept: cs.length, dropped: 0 };
    }

    // 默认：剥成游客
    const kept = cs.filter(c => GUEST_WHITELIST.test(c.name));
    return {
      cookie: kept.map(c => c.name + '=' + c.value).join('; '),
      loggedIn,
      kept: kept.length,
      dropped: cs.length - kept.length
    };
  } catch (e) {
    return { cookie: '', loggedIn: false, kept: 0, dropped: 0 };
  }
}

function buildHeaders(cookieStr, bodyLen) {
  return {
    'User-Agent': UA,
    'Accept-Encoding': 'gzip',
    'Cookie': cookieStr,
    'Content-Type': 'application/json',
    'Content-Length': bodyLen,
    /* AGW_JS_CONV（2026-11-16）：页面自己发请求时带这个头，是 API 网关的响应格式开关。
       抓包实证：页面 tool/exec 带 Agw-Js-Conv: str，且返回 200 + 空 body。 */
    'Agw-Js-Conv': 'str',
    'Accept': 'application/json, text/plain, */*',
    /* SEC_CH_UA（2026-11-16）：页面请求带这组客户端提示头，我们原来一个都没有。
       UA 是 157 的 Edge WebView2，这里保持一致。 */
    'sec-ch-ua': '"Chromium";v="157", "Microsoft Edge WebView2";v="157", "Not-A.Brand";v="99", "Microsoft Edge";v="157"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'Origin': 'https://www.doubao.com',
    /* SEC_FETCH（2026-11-16）：浏览器自动加的这组头，纯 Node 请求默认没有。
       实证：同一份 cookie 下 doc/get 能进业务网关（响应头有 tt_agw / agw-login=1），
       而 tool/exec 没有 tt_agw、带 x-hcs-proxy-type / x-ccdn-* → 被 CDN 层拦。
       补齐真浏览器会带的这套头。 */
    'Sec-Fetch-Site': 'same-origin',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Dest': 'empty',
    'Accept-Language': 'zh-CN,zh;q=0.9',
    'Referer': 'https://www.doubao.com/chat/'
  };
}

/* GRAFT_PAGE_FETCH（2026-11-16，真机诊断结论）：
   纯 Node 的 https 请求发 tool/exec 会被 CDN 层拦掉：
     doc/get  → server-timing 里有 tt_agw、响应头有 x-tt-agw-login:1（进了业务网关）
     tool/exec → 没有 tt_agw，只有 x-hcs-proxy-type / x-ccdn-*（边缘层直接 200 空 body）
   补 UA / sec-ch-ua / sec-fetch / Origin / Agw-Js-Conv 都无效，判定是 TLS 指纹层面的拦截。
   所以在**隐藏的游客窗口里**用页面自己的 fetch 发这个请求，走浏览器网络栈。 */
async function postViaPage(pageWin, port, pathStr, bodyObj, runtimeQuery, requestOpts) {
  try {
    var wvMod = require('./ext-window.js');
    var httpJson = wvMod.httpJson, connectCDP = wvMod.connectCDP;
    var list = await httpJson(port, '/json/list');
    var page = (list || []).find(function (x) { return x.type === 'page' && /doubao/.test(String(x.url)); });
    if (!page) return { status: 0, body: 'ERR:no-page', headers: {} };
    var cdp = await connectCDP(page.webSocketDebuggerUrl);
    var fullUrl = 'https://www.doubao.com' + pathStr + '?' + guestQuery(runtimeQuery);
    var bodyStr = JSON.stringify(bodyObj || {});
    var contentType = String((requestOpts && requestOpts.contentType) || 'application/json');
    /* 页面真实的 canvas tool/exec 是 XMLHttpRequest，不是 fetch。
       两者在网关侧会留下不同 rtype；fetch 会得到 200 空响应但不建任务。 */
    var expr = '(function(){return new Promise(function(resolve){try{'
      + 'var x=new XMLHttpRequest();x.open("POST",' + JSON.stringify(fullUrl) + ',true);x.withCredentials=true;'
      + 'x.setRequestHeader("Content-Type",' + JSON.stringify(contentType) + ');'
      + 'x.setRequestHeader("Agw-Js-Conv","str");'
      + 'x.setRequestHeader("Accept","application/json, text/plain, */*");'
      + 'x.onload=function(){var hs={};try{String(x.getAllResponseHeaders()||"").trim().split(/\\r?\\n/).forEach(function(s){var i=s.indexOf(":");if(i>0)hs[s.slice(0,i).toLowerCase()]=s.slice(i+1).trim();});}catch(e){}resolve(JSON.stringify({status:x.status,body:String(x.responseText||""),headers:hs}));};'
      + 'x.onerror=function(){resolve(JSON.stringify({status:0,body:"ERR:xhr",headers:{}}));};'
      + 'x.send(' + JSON.stringify(bodyStr) + ');'
      + '}catch(e){resolve(JSON.stringify({status:0,body:"ERR:"+e.message,headers:{}}));}});})()';
    var res = await cdp.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, 45000);
    try { cdp.close && cdp.close(); } catch (e2) { }
    var rt = (res && res.result) || {};
    var val = null;
    if (rt.result && rt.result.value !== undefined) val = rt.result.value;
    else if (rt.value !== undefined) val = rt.value;
    if (!val) return { status: 0, body: 'ERR:no-result ' + JSON.stringify(res || {}).slice(0, 200), headers: {} };
    var out = JSON.parse(String(val));
    gLog('页面协议[' + String(pathStr) + ']：status=' + out.status + ' 长度=' + String(out.body || '').length
      + ' content-type=' + String((out.headers && out.headers['content-type']) || '?'));
    return out;
  } catch (e) {
    return { status: 0, body: 'ERR:' + ((e && e.message) || e), headers: {} };
  }
}

/*
 * 页面进入画布后会补齐这一组“能力初始化”请求；它们不创建任务、不消耗额度。
 * 访客不能点 UI，仍由隐藏窗口中的原生 XHR 发出，保证 TLS/会话与页面一致。
 * /im/* 必须使用 application/json; encoding=utf-8，否则服务端会回 712012002。
 */
const _GUEST_AB_BOT = '7338286299411103781';
const _GUEST_AB_ITEMS = ['45033999706177282', '45337547893174274', '44955608968498434', '45337607735734274', '45337328844214274', '45338982632595202', '45353098135744514', '45336830795031554'];
const _GUEST_AB_ITEMS_CANVAS = ['45033999706177282', '45337547893174274'];

function _guestResponseCode(response) {
  try { return Number(JSON.parse(String((response && response.body) || '')).code); } catch (e) { return NaN; }
}

async function guestCanvasInitChain(pageWin, pagePort, runtimeQuery, conversationId) {
  const conv = String(conversationId || '');
  const imOpts = { contentType: 'application/json; encoding=utf-8' };
  const normalOpts = { contentType: 'application/json' };
  const call = async function (label, pathStr, body, opts) {
    const r = await postViaPage(pageWin, pagePort, pathStr, body, runtimeQuery, opts);
    const code = _guestResponseCode(r);
    gLog('画布能力初始化[' + label + '] HTTP=' + String(r.status || 0)
      + ' code=' + (Number.isFinite(code) ? code : '?'));
    return r;
  };
  try {
    if (conv) await call('conv_info', '/im/conversation/info', {
      cmd: 1110,
      uplink_body: { get_conv_info_uplink_body: { conversation_id: conv, bot_id: '', ext: { cold_start: 'true' }, conversation_type: 3, option: { need_bot_info: true } } },
      sequence_id: _guestUuid(), channel: 2, version: '1'
    }, imOpts);
    await call('slot_input_list', '/alice/slot/input/list', conv
      ? { bot_id: _GUEST_AB_BOT, conversation_id: conv, local_skill_scope: { mode: 1 } }
      : { bot_id: _GUEST_AB_BOT, local_skill_scope: { mode: 1 } }, normalOpts);
    await call('active_switch_banner', '/alice/bot/action_bar_v3/active_switch_banner', {
      language_code: 'zh', bot_id: _GUEST_AB_BOT, conversation_id: conv
    }, normalOpts);
    await call('brief_list', '/alice/slot/action_bar_v3/brief_list', {
      language_code: 'zh', bot_id: _GUEST_AB_BOT, conversation_id: conv
    }, normalOpts);
    await call('get_item_conf_all', '/alice/slot/action_bar_v3/get_item_conf', {
      language_code: 'zh', bot_id: _GUEST_AB_BOT, item_ids: _GUEST_AB_ITEMS
    }, normalOpts);
    await call('get_item_conf_canvas', '/alice/slot/action_bar_v3/get_item_conf', {
      language_code: 'zh', bot_id: _GUEST_AB_BOT, conversation_id: conv,
      item_ids: _GUEST_AB_ITEMS_CANVAS, biz_param: { client_scene: 'canvas' }
    }, normalOpts);
    if (conv) {
      await call('batch_get', '/im/conversation/batch_get', {
        cmd: 1111,
        uplink_body: { batch_get_conv_info_uplink_body: { conversation_id: [conv], option: { recent_message_count_per_conv: 1 }, ext: {} } },
        sequence_id: _guestUuid(), channel: 2, version: '1'
      }, imOpts);
      await call('mark_conv_read', '/im/message/mark_conv_read', {
        cmd: 2100,
        uplink_body: { mark_conv_read_uplink_body: { conversation_id: conv, conversation_type: 3 } },
        sequence_id: _guestUuid(), channel: 2, version: '1'
      }, imOpts);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e) };
  }
}

/*
 * 纯协议创建画布不会自动让浏览器进入该画布。豆包把当前 document 的
 * Referer / 画布初始化状态也作为 tool/exec 的上下文，因此游客窗口必须
 * 在提交前真实进入新对话；不可通过伪造 Referer 替代。
 */
async function navigatePageToConversation(port, conversationId) {
  try {
    var wvMod = require('./ext-window.js');
    var list = await wvMod.httpJson(port, '/json/list');
    var page = (list || []).find(function (x) { return x.type === 'page' && /doubao/.test(String(x.url)); });
    if (!page) return { ok: false, reason: 'no-page' };
    var cdp = await wvMod.connectCDP(page.webSocketDebuggerUrl);
    var targetUrl = 'https://www.doubao.com/chat/' + encodeURIComponent(String(conversationId));
    await cdp.send('Page.enable', {}, 8000).catch(function () { });
    await cdp.send('Page.navigate', { url: targetUrl }, 15000);
    try { cdp.close && cdp.close(); } catch (e0) { }
    var until = Date.now() + 18000;
    while (Date.now() < until) {
      await new Promise(function (resolve) { setTimeout(resolve, 500); });
      list = await wvMod.httpJson(port, '/json/list');
      page = (list || []).find(function (x) { return x.type === 'page' && /doubao/.test(String(x.url)); });
      if (page && String(page.url).indexOf('/chat/' + String(conversationId)) >= 0) {
        gLog('游客窗口已进入新画布对话');
        return { ok: true, url: page.url };
      }
    }
    return { ok: false, reason: 'navigate-timeout' };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e) };
  }
}

function _guestUuid() {
  try { return crypto.randomUUID(); } catch (e) { return String(Date.now()) + '-' + Math.random().toString(16).slice(2); }
}

async function guestPageInit(pageWin, pagePort, runtimeQuery, conversationId, isImage) {
  if (!pageWin || !pagePort) return { ok: false, reason: 'no-guest-page' };
  try {
    /* 新会话里的 artifact 必须先被读取一次，服务端才会把画布视为已打开。 */
    var chain = await postViaPage(pageWin, pagePort, '/im/chain/single', {
      cmd: 3100,
      uplink_body: { pull_singe_chain_uplink_body: {
        conversation_id: String(conversationId), anchor_index: 9007199254740991,
        conversation_type: 3, direction: 1, limit: 20, ext: {}, filter: { index_list: [] },
        evaluate_ab_params: '', evaluate_common_params: '', option: { lazy_load_strategy: 0 }
      } }, sequence_id: _guestUuid(), channel: 2, version: '1'
    }, runtimeQuery, { contentType: 'application/json; encoding=utf-8' });
    var artifact = '';
    try {
      var m = String(chain.body || '').match(/"artifact_version_id"\s*:\s*"([0-9]+)"/);
      if (m) artifact = m[1];
    } catch (e0) { }
    if (artifact) {
      var meta = await postViaPage(pageWin, pagePort, '/samantha/creation/artifact/meta/get_by_version', {
        artifact_version_id: artifact
      }, runtimeQuery);
      gLog('画布初始化：artifact meta=' + String(meta.status || 0));
    } else {
      gLog('画布初始化：未从对话读到 artifact_version_id（继续导航）');
    }

    var nav = await navigatePageToConversation(pagePort, conversationId);
    gLog('画布初始化：进入画布=' + (nav.ok ? '成功' : '失败:' + nav.reason));
    if (!nav.ok) return nav;

    var capability = await guestCanvasInitChain(pageWin, pagePort, runtimeQuery, conversationId);
    gLog('画布初始化：能力链=' + (capability.ok ? '完成' : '异常:' + capability.reason));
    if (!capability.ok) return capability;

    var config = await postViaPage(pageWin, pagePort, '/creativity/user_config/get', {}, runtimeQuery);
    gLog('画布初始化：user_config=' + String(config.status || 0));
    /* 页面进入视频/图片能力时还会拉技能包；这是能力初始化而非生成。 */
    var pack = await postViaPage(pageWin, pagePort, '/samantha/skill/pack', {
      skill_type: isImage ? 16 : 17
    }, runtimeQuery);
    gLog('画布初始化：skill_pack=' + String(pack.status || 0));
    return { ok: Number(config.status) === 200 };
  } catch (e) {
    gLog('画布初始化异常：' + String((e && e.message) || e));
    return { ok: false, reason: String((e && e.message) || e) };
  }
}

async function reportGuestCreateCanvas(pageWin, pagePort, runtimeQuery) {
  if (!pageWin || !pagePort) return { ok: false, reason: 'no-guest-page' };
  try {
    const report = await postViaPage(pageWin, pagePort, '/alice/slot/input/report', {
      items: [{ item_type: 4, id: 'create-canvas', used_at_ms: Date.now() }]
    }, runtimeQuery);
    gLog('画布初始化：create-canvas 上报=' + String(report.status || 0));
    return { ok: Number(report.status) === 200 };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e) };
  }
}

/* 页面上传图片后的必要资源链：两个接口共享同一个 RFC4122 v1 identifier。 */
let _guestUuidV1Last = 0n;
const _guestUuidV1Node = crypto.randomBytes(6);
_guestUuidV1Node[0] |= 1;
const _guestUuidV1Clock = crypto.randomBytes(2).readUInt16BE(0) & 0x3fff;
function _guestUuidV1() {
  let ts = (BigInt(Date.now()) + 12219292800000n) * 10000n;
  if (ts <= _guestUuidV1Last) ts = _guestUuidV1Last + 1n;
  _guestUuidV1Last = ts;
  const hex = function (n, len) { return n.toString(16).padStart(len, '0'); };
  const timeLow = Number(ts & 0xffffffffn);
  const timeMid = Number((ts >> 32n) & 0xffffn);
  const timeHigh = Number((ts >> 48n) & 0x0fffn) | 0x1000;
  const hi = ((_guestUuidV1Clock >> 8) & 0x3f) | 0x80;
  const lo = _guestUuidV1Clock & 0xff;
  return hex(timeLow, 8) + '-' + hex(timeMid, 4) + '-' + hex(timeHigh, 4) + '-'
    + hex(hi, 2) + hex(lo, 2) + '-' + _guestUuidV1Node.toString('hex');
}

async function guestPrepareCanvasAttachments(pageWin, pagePort, runtimeQuery, attachments) {
  const list = (Array.isArray(attachments) ? attachments : []).filter(function (x) { return x && x.uri; });
  if (!list.length) return { ok: true, count: 0 };
  if (!pageWin || !pagePort) return { ok: false, reason: 'no-guest-page' };
  list.forEach(function (x) { if (!x.identifier) x.identifier = _guestUuidV1(); });
  const localMessageId = _guestUuidV1();

  const preJob = (async function () {
    let preGenerateId = '';
    let ok = 0;
    for (const image of list) {
      const payload = {
        uplink_entity: {
          entity_type: 2,
          entity_content: { image: { key: String(image.uri) } },
          identifier: String(image.identifier)
        },
        bot_id: '7338286299411103781',
        local_message_id: localMessageId
      };
      if (preGenerateId) payload.pre_generate_id = preGenerateId;
      const r = await postViaPage(pageWin, pagePort, '/alice/message/pre_handle_v2_without_conv', payload, runtimeQuery);
      let j = null; try { j = JSON.parse(String(r.body || '')); } catch (e) { }
      if (j && j.code === 0) ok += 1;
      if (j && j.data && j.data.pre_generate_id) preGenerateId = String(j.data.pre_generate_id);
    }
    return { ok: ok === list.length, okCount: ok, preGenerateId: preGenerateId };
  })();

  const registerJobs = list.map(async function (image) {
    const body = {
      tenant_id: '5', scene_id: '148', resource_list: [{
        uri: String(image.uri), resource_type: 2,
        meta: { image_meta: {
          data: { md5: String(image.md5 || ''), identifier: String(image.identifier) },
          parse_extra: {},
          image_info: {
            width: Number(image.width) || 1024, height: Number(image.height) || 1024,
            size: Number(image.size) || 0, md5: String(image.md5 || ''),
            file_name: String(image.name || 'image.png')
          }
        } }
      }]
    };
    const r = await postViaPage(pageWin, pagePort, '/alice/resource/register', body, runtimeQuery);
    let j = null; try { j = JSON.parse(String(r.body || '')); } catch (e) { }
    return !!(j && j.code === 0);
  });
  const both = await Promise.all([preJob, Promise.all(registerJobs)]);
  const pre = both[0], registered = both[1];
  const registerCount = registered.filter(Boolean).length;
  gLog('参考图预处理=' + pre.okCount + '/' + list.length + '，资源注册=' + registerCount + '/' + list.length);
  return { ok: !!pre.ok && registerCount === list.length, count: list.length };
}

async function post(cookieStr, pathStr, bodyObj, runtimeQuery, extraHeaders) {
  const b = Buffer.from(JSON.stringify(bodyObj || {}), 'utf8');
  const h = buildHeaders(cookieStr, b.length);
  /* POST_EXTRA_HEADERS（2026-11-16）：tool/exec 要带和页面一致的 Referer（含具体会话）。 */
  if (extraHeaders && typeof extraHeaders === 'object') Object.assign(h, extraHeaders);
  return httpPost('www.doubao.com', pathStr + '?' + guestQuery(runtimeQuery), h, b);
}

/* 画布的一组请求必须来自同一个浏览器上下文；否则服务端会出现“actions=0 成功、exec 空收单”。 */
async function postGuestCanvas(cookieStr, pathStr, bodyObj, runtimeQuery, pageWin, pagePort, extraHeaders) {
  if (pageWin && pagePort) return await postViaPage(pageWin, pagePort, pathStr, bodyObj, runtimeQuery);
  return await post(cookieStr, pathStr, bodyObj, runtimeQuery, extraHeaders);
}

/**
 * 建画布
 * @returns {{wsid, conv}}
 */
async function createCanvas(cookieStr, runtimeQuery, pageWin, pagePort) {
  const body = {
    req: {
      conversation_id: '0',
      title: '新画布',
      initial_assets: [],
      create_new_conversation: true,
      conversation_init_ext: JSON.stringify({
        agent_task_param: JSON.stringify({ runtime_type: 1 }),
        /* 对齐页面真实 doc/create 抓包；该值属于创建画布的能力上下文。 */
        mode_id: '3', model_item_key: '9', reasoning_effort: '8'
      })
    }
  };
  const r = await postGuestCanvas(cookieStr, '/creativity/canvas_workspace/doc/create', body, runtimeQuery, pageWin, pagePort);
  let j;
  try { j = JSON.parse(r.body); } catch (e) { return { ok: false, reason: '建画布返回非 JSON: ' + r.body.slice(0, 120) }; }
  if (j.code !== 0) { gLog('建画布失败 code=' + j.code + ' ' + (j.msg || '')); return { ok: false, reason: '准备失败，请稍后重试' }; }
  const sn = (j.data && j.data.snapshot) || {};
  const doc = sn.doc || {};
  return {
    ok: true,
    wsid: doc.canvas_workspace_id || sn.canvas_workspace_id,
    conv: String(sn.conversation_id || j.data.conversation_id || '')
  };
}

/**
 * 提交生成
 */

/* GUEST_TOS_UPLOAD — 参考图上传（和 main.js 的 protocolUploadImage 同一套 TOS 四步）：
     ① POST /alice/resource/prepare_upload  → upload_auth_token{access_key,secret_key,session_token}
     ② GET  /top/v1?Action=ApplyImageUpload（AWS SigV4）→ UploadAddress{StoreInfos,UploadHosts,SessionKey}
     ③ POST https://<UploadHosts[0]>/upload/v1/<StoreUri>  必带 Content-CRC32 / Content-Disposition / X-Storage-U
     ④ POST /top/v1?Action=CommitImageUpload（SigV4，多签 x-amz-content-sha256）→ Result.Results[0].Uri
   返回 { uri, name, width, height, format }，直接塞进 operation.attachments。 */
function tosQuery(runtimeQuery) { return queryWithRuntime(cfg('tosQ'), runtimeQuery); }

function sha256Hex(s) { return crypto.createHash('sha256').update(s, 'utf8').digest('hex'); }
function hmacBuf(k, s) { return crypto.createHmac('sha256', k).update(s, 'utf8').digest(); }
function amzDate() { return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }

// AWS SigV4（imagex / cn-north-1）
function sigV4(method, query, signedHeaders, canonHeaders, payloadHash, amz, secret) {
  const cr = [method, '/top/v1', query, canonHeaders, signedHeaders, payloadHash].join('\n');
  const day = amz.slice(0, 8);
  const scope = day + '/cn-north-1/imagex/aws4_request';
  const sts = ['AWS4-HMAC-SHA256', amz, scope, sha256Hex(cr)].join('\n');
  const k = hmacBuf(hmacBuf(hmacBuf(hmacBuf('AWS4' + secret, day), 'cn-north-1'), 'imagex'), 'aws4_request');
  return { scope: scope, sig: crypto.createHmac('sha256', k).update(sts, 'utf8').digest('hex') };
}

// CRC32（TOS 必需，少了报 4099 Read IO Error）
const CRC_TAB = (function () {
  const t = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32Hex(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TAB[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return ((c ^ 0xFFFFFFFF) >>> 0).toString(16).padStart(8, '0');
}

// PNG / JPEG 读宽高（不依赖 electron）
function imageSize(buf, ext) {
  try {
    if (ext === 'png' && buf.length > 24) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if ((ext === 'jpg' || ext === 'jpeg') && buf.length > 4) {
      let i = 2;
      while (i < buf.length - 8) {
        if (buf[i] !== 0xFF) { i += 1; continue; }
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch (e) { }
  return { width: 0, height: 0 };
}

async function uploadImage(cookieStr, filePath, runtimeQuery) {
  const buf = fs.readFileSync(filePath);
  const extRaw = String(path.extname(filePath) || '.png').replace('.', '').toLowerCase() || 'png';
  const ext = '.' + extRaw;

  // ── ① prepare_upload
  const r0raw = await postRaw('www.doubao.com', '/alice/resource/prepare_upload?' + tosQuery(runtimeQuery), cookieStr,
    JSON.stringify({ tenant_id: '5', scene_id: '5', resource_type: 2 }));
  let r0 = null;
  try { r0 = JSON.parse(r0raw.body); } catch (e) { throw new Error('prepare_upload 非 JSON: ' + r0raw.body.slice(0, 120)); }
  const au = r0 && r0.data && r0.data.upload_auth_token;
  if (!au || !au.secret_key) throw new Error('prepare_upload 没给密钥 code=' + r0.code + ' ' + (r0.msg || ''));
  const svc = String((r0.data && r0.data.service_id) || 'a9rns2rl98');

  // ── ② ApplyImageUpload
  const qp = {
    Action: 'ApplyImageUpload', Version: '2018-08-01', ServiceId: svc,
    NeedFallback: 'true', FileSize: String(buf.length), FileExtension: ext,
    s: crypto.randomBytes(6).toString('hex')
  };
  const cq = Object.keys(qp).sort().map(function (k) { return k + '=' + encodeURIComponent(qp[k]); }).join('&');
  const amz1 = amzDate();
  const sh1 = 'x-amz-date;x-amz-security-token';
  const ch1 = 'x-amz-date:' + amz1 + '\n' + 'x-amz-security-token:' + au.session_token + '\n';
  const s1 = sigV4('GET', cq, sh1, ch1, sha256Hex(''), amz1, au.secret_key);

  const r1raw = await postRaw('www.doubao.com', '/top/v1?' + cq, cookieStr, null, {
    'Authorization': 'AWS4-HMAC-SHA256 Credential=' + au.access_key + '/' + s1.scope
      + ', SignedHeaders=' + sh1 + ', Signature=' + s1.sig,
    'x-amz-security-token': au.session_token,
    'X-Amz-Date': amz1,
    'accept': 'application/json'
  }, 'GET');
  let r1 = null;
  try { r1 = JSON.parse(r1raw.body); } catch (e) { throw new Error('ApplyImageUpload 非 JSON: ' + r1raw.body.slice(0, 120)); }
  const ua = r1 && r1.Result && r1.Result.UploadAddress;
  if (!ua || !ua.StoreInfos || !ua.StoreInfos[0]) throw new Error('ApplyImageUpload 失败: ' + JSON.stringify(r1).slice(0, 200));
  const si = ua.StoreInfos[0];
  const host = (ua.UploadHosts || [])[0] || 'tos-d-cu-hl.snssdk.com';

  // ── ③ 传字节
  const crcHex = crc32Hex(buf);
  const r2raw = await postRaw(host, '/upload/v1/' + si.StoreUri, cookieStr, buf, {
    'Authorization': si.Auth,
    'Content-Type': 'application/octet-stream',
    'Content-CRC32': crcHex,
    'Content-Disposition': 'attachment; filename="undefined"',
    'X-Storage-U': '',
    'Referer': 'https://www.doubao.com/'
  }, 'POST', true);
  let r2 = null;
  try { r2 = JSON.parse(r2raw.body); } catch (e) { throw new Error('TOS 上传非 JSON: ' + r2raw.body.slice(0, 120)); }
  if (!r2 || Number(r2.code) !== 2000) throw new Error('TOS 上传失败 code=' + (r2 && r2.code) + ' ' + JSON.stringify(r2).slice(0, 150) + '（CRC32=' + crcHex + '）');

  // ── ④ CommitImageUpload
  const body4 = JSON.stringify({ SessionKey: ua.SessionKey });
  const hs = sha256Hex(body4);
  const qp2 = { Action: 'CommitImageUpload', Version: '2018-08-01', ServiceId: svc };
  const cq2 = Object.keys(qp2).sort().map(function (k) { return k + '=' + encodeURIComponent(qp2[k]); }).join('&');
  const amz2 = amzDate();
  const sh2 = 'x-amz-content-sha256;x-amz-date;x-amz-security-token';
  const ch2 = 'x-amz-content-sha256:' + hs + '\n' + 'x-amz-date:' + amz2 + '\n' + 'x-amz-security-token:' + au.session_token + '\n';
  const s2 = sigV4('POST', cq2, sh2, ch2, hs, amz2, au.secret_key);

  const r3raw = await postRaw('www.doubao.com', '/top/v1?' + cq2, cookieStr, body4, {
    'content-type': 'application/json',
    'accept': 'application/json',
    'Authorization': 'AWS4-HMAC-SHA256 Credential=' + au.access_key + '/' + s2.scope
      + ', SignedHeaders=' + sh2 + ', Signature=' + s2.sig,
    'x-amz-content-sha256': hs,
    'x-amz-security-token': au.session_token,
    'X-Amz-Date': amz2
  });
  let r3 = null;
  try { r3 = JSON.parse(r3raw.body); } catch (e) { throw new Error('CommitImageUpload 非 JSON: ' + r3raw.body.slice(0, 120)); }
  const res0 = r3 && r3.Result && r3.Result.Results && r3.Result.Results[0];
  if (!res0 || !res0.Uri) throw new Error('CommitImageUpload 失败: ' + JSON.stringify(r3).slice(0, 200));

  const sz = imageSize(buf, extRaw);
  return { uri: res0.Uri, name: path.basename(filePath), width: sz.width, height: sz.height, format: extRaw };
}

// 通用 POST/GET（返回 {status, body}）
function postRaw(host, pathStr, cookieStr, body, extraHeaders, method, isBinary) {
  return new Promise(function (resolve, reject) {
    const hdrs = {
      'Cookie': cookieStr,
      'User-Agent': UA,
      'Referer': 'https://www.doubao.com/',
      'Accept': 'application/json'
    };
    let payload = null;
    if (body !== null && body !== undefined) {
      if (isBinary) {
        payload = body;
        hdrs['Content-Length'] = String(body.length);
      } else {
        payload = Buffer.from(String(body), 'utf8');
        hdrs['Content-Type'] = 'application/json';
        hdrs['Content-Length'] = String(payload.length);
      }
    }
    if (extraHeaders) Object.keys(extraHeaders).forEach(function (k) { hdrs[k] = extraHeaders[k]; });

    const r = https.request({
      hostname: host,
      path: pathStr,
      method: method || 'POST',
      headers: hdrs,
      rejectUnauthorized: false
    }, function (res) {
      const chunks = [];
      res.on('data', function (c) { chunks.push(c); });
      res.on('end', function () {
        resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    r.on('error', reject);
    r.setTimeout(30000, function () { r.destroy(); reject(new Error('timeout')); });
    if (payload) r.write(payload);
    r.end();
  });
}

/* GUEST_ITEM_FIRST（2026-11-16，真机诊断确认）：
   豆包现在要求**节点必须先存在**，tool/exec 只是往已有节点上提交生成任务。
   我们用自己编的 nodeId 直接 tool/exec，服务端返回 200 空 body 但什么都不做
   （doc/get 里 节点数=0、version 还是 1）。
   页面真实流程是：doc/actions(type 101) 建节点 → doc/get 拿真实 id + version → tool/exec。
   这里按同样顺序补上。 */

function _mkTargetItem(id, isImage) {
  return {
    id: String(id || ''),
    type: isImage ? 101 : 102,
    title: isImage ? '图片' : '视频',
    frame_id: '',
    /* 与页面首次创建节点一致：初始节点在原点、层级为 0；后续 type:103 再按比例定稿。 */
    transform: { x: 0, y: 0, width: 2048, height: 2048, rotation: 0, z_index: 0, flip_horizontal: false, flip_vertical: false },
    status: 1,
    version: 1,
    created_by: 2,
    ext: {},
    asset: { asset_key: '', asset_short_url: '', type: isImage ? 1 : 2, ext: {}, status: 0, video_info: {} }
  };
}

/* 建节点：doc/actions type=101（新增） */
async function createCanvasItem(cookieStr, wsid, workspaceVersion, isImage, runtimeQuery, pageWin, pagePort, itemId) {
  const body = {
    req: {
      canvas_workspace_id: wsid,
      workspace_version: String(workspaceVersion || '0'),
      actions: [{
        type: 101,
        /* 画布刚创建后的首个节点永远基于空文档版本 0；workspace_version 是画布版本，不是 action base_version。 */
        base_version: '0',
        target_item: _mkTargetItem(itemId || '', isImage)
      }]
    }
  };
  const r = await postGuestCanvas(cookieStr, '/creativity/canvas_workspace/doc/actions', body, runtimeQuery, pageWin, pagePort);
  let j = null;
  try { j = r.body ? JSON.parse(r.body) : null; } catch (e) { }
  gLog('doc/actions 建节点：status=' + r.status + ' code=' + (j ? j.code : '非JSON')
    + ' 长度=' + String(r.body || '').length + (j ? '' : ' body=' + String(r.body || '').slice(0, 200)));
  const rr = (j && j.data && Array.isArray(j.data.results) && j.data.results[0]) || {};
  return {
    ok: !!(j && j.code === 0),
    json: j,
    resultItem: rr.result_item || null,
    workspaceVersion: String((j && j.data && j.data.workspace_version) || ''),
    currentVersion: String(rr.current_version || '')
  };
}

/*
 * 游客提交也必须与页面保持同一条版本链：
 *   type:101（建空节点 v1）→ type:103（按比例定稿 v2）→ tool/exec。
 * 少了 type:103 时网关仍会回 200 空响应，但服务端不会创建生成任务。
 */
function _guestRatioTransform(ratio) {
  const map = {
    '1:1': [2048, 2048], '16:9': [2560, 1440], '9:16': [1440, 2560],
    '4:3': [2560, 1920], '3:4': [1920, 2560], '21:9': [2560, 1097], 'auto': [2048, 2048]
  };
  const wh = map[String(ratio || 'auto')] || map.auto;
  return {
    x: Math.round((2048 - wh[0]) / 2), y: Math.round((2048 - wh[1]) / 2),
    width: wh[0], height: wh[1], rotation: 0, z_index: 0,
    flip_horizontal: false, flip_vertical: false
  };
}

function _guestCleanItem(item, isImage, fallbackId, sentTransform) {
  const it = item || {};
  /* type:103 的响应 result_item 有时仍带创建节点时的 2048×2048 transform。
     这不是服务端认可的最终画布坐标：手动成功包的 tool/exec 必须沿用
     type:103 发送的 transform（例如 16:9 为 -256,304,2560,1440）。
     所以先以响应对象补字段，再由本次已发送的定稿坐标覆盖，不能反过来。 */
  const tr = Object.assign({}, it.transform || {}, sentTransform || _guestRatioTransform('auto'));
  return {
    id: String(it.id || fallbackId || ''),
    type: Number(it.type) || (isImage ? 101 : 102),
    title: String(it.title || (isImage ? '图片' : '视频')),
    frame_id: String(it.frame_id || ''),
    transform: {
      x: Number(tr.x) || 0, y: Number(tr.y) || 0,
      width: Number(tr.width) || 2048, height: Number(tr.height) || 2048,
      rotation: Number(tr.rotation) || 0,
      z_index: (tr.z_index === undefined || tr.z_index === null) ? 0 : Number(tr.z_index),
      flip_horizontal: !!tr.flip_horizontal, flip_vertical: !!tr.flip_vertical
    },
    status: (it.status === undefined || it.status === null) ? 1 : Number(it.status),
    version: Number(it.version) || 1,
    created_by: (it.created_by === undefined || it.created_by === null) ? 2 : Number(it.created_by),
    ext: it.ext || {},
    asset: {
      asset_key: String((it.asset && it.asset.asset_key) || ''),
      asset_short_url: String((it.asset && it.asset.asset_short_url) || ''),
      type: Number(it.asset && it.asset.type) || (isImage ? 1 : 2),
      ext: (it.asset && it.asset.ext) || {},
      status: (it.asset && it.asset.status !== undefined && it.asset.status !== null) ? Number(it.asset.status) : 0,
      video_info: (it.asset && it.asset.video_info) || {}
    }
  };
}

async function finalizeCanvasItem(cookieStr, wsid, workspaceVersion, item, isImage, ratio, runtimeQuery, pageWin, pagePort) {
  const transform = _guestRatioTransform(ratio);
  const baseVersion = String(Number((item && item.version) || 1));
  const target = _guestCleanItem(item, isImage, item && item.id, transform);
  target.version = Number(baseVersion) + 1;
  const body = {
    req: {
      canvas_workspace_id: wsid,
      workspace_version: String(workspaceVersion || ''),
      actions: [{ type: 103, base_version: baseVersion, target_item: target }]
    }
  };
  const r = await postGuestCanvas(cookieStr, '/creativity/canvas_workspace/doc/actions', body, runtimeQuery, pageWin, pagePort);
  let j = null;
  try { j = r.body ? JSON.parse(r.body) : null; } catch (e) { }
  const rr = (j && j.data && Array.isArray(j.data.results) && j.data.results[0]) || {};
  const result = rr.result_item || null;
  gLog('doc/actions 定稿(type:103)：status=' + r.status + ' code=' + (j ? j.code : '非JSON')
    + ' ws=' + String((j && j.data && j.data.workspace_version) || '?')
    + ' item.v=' + String((result && result.version) || target.version)
    + ' transform=' + JSON.stringify(transform));
  return {
    ok: !!(j && j.code === 0), json: j, targetItem: target,
    resultItem: result,
    workspaceVersion: String((j && j.data && j.data.workspace_version) || ''),
    currentVersion: String(rr.current_version || '')
  };
}

/* 读快照：拿 version + items（节点 id） */
async function readSnapshot(cookieStr, wsid, conv, runtimeQuery, pageWin, pagePort) {
  const body = { req: { conversation_id: String(conv), canvas_workspace_id: wsid, need_idgen_session: true } };
  const r = await postGuestCanvas(cookieStr, '/creativity/canvas_workspace/doc/get', body, runtimeQuery, pageWin, pagePort);
  /* DOCGET_HDR（2026-11-16 诊断）：对比 doc/get 与 tool/exec 的响应头。
     如果 doc/get 有 server-timing 的 tt_agw 段、而 tool/exec 没有，
     说明只有 tool/exec 被边缘层特殊拦截；两个都没有则说明纯 Node 请求整体不进 AGW。
     加 _hdrLog 参数，只在第一次打印，避免刷屏。 */
  if (!readSnapshot._hdrOnce) {
    readSnapshot._hdrOnce = true;
    try {
      const _h = (r && r.headers) || {};
      gLog('doc/get 响应头：status=' + r.status + ' server=' + (_h['server'] || '?')
        + ' agw-login=' + (_h['x-tt-agw-login'] || '?')
        + ' server-timing=' + (_h['server-timing'] || '?')
        + ' content-type=' + (_h['content-type'] || '?'));
    } catch (eH2) { }
  }
  let j = null;
  try { j = r.body ? JSON.parse(r.body) : null; } catch (e) { }
  if (!j) return { ok: false, version: '0', items: {}, idgenSession: '' };
  const sn = (j.data && j.data.snapshot) || {};
  const doc = sn.doc || {};
  return {
    ok: j.code === 0,
    version: String(sn.version || doc.version || j.data && j.data.info && j.data.info.version || '0'),
    items: doc.items || {},
    idgenSession: String((j.data && j.data.idgen_session) || '')
  };
}

function _guestNodeId(idgenSession) {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  let prefix = '';
  for (let i = 0; i < 8; i += 1) prefix += chars[Math.floor(Math.random() * chars.length)];
  const mid = String(idgenSession || '').trim();
  return mid ? (prefix + '-' + mid + '-0202') : '';
}

async function submit(cookieStr, wsid, conv, opts) {
  const o = opts || {};

  /* GUEST_MODEL_MAP_V2 — 和「新方法（云画布）」完全同一张表（2026-11-11 抓包实测）：
       界面上选「Seedance 2.0 Fast」，豆包页面自己发出去的 use_model 就是 seedance_v2.0；
       Mini → seedance_v2.0_mini；Pro → seedance_v2.0_std；2.5 → seedance_v2.5。
     原来直接透传软件内部 id（seedance-2-fast），豆包不认 → 悄悄回落默认档或直接生成失败。
     图片用显示名（Seedream 5.0 Flash / Pro / 4.5 / 4.0），和旧方法一致。 */
  (function () {
    const kind = String(o.kind || 'video');
    const raw = String(o.model || o.modelId || '');
    if (!raw) return;

    if (kind === 'image') {
      const label = String(o.modelLabel || '');
      let wire = label ? label.split('·')[0].trim() : '';
      if (!wire) {
        /* 图片 wire 名来自 DLL（cfg('images')） */
        const im = cfg('images');
        const low = raw.toLowerCase();
        if (low.indexOf('5-pro') >= 0) wire = im['5-pro'];
        else if (low.indexOf('4.5') >= 0 || low.indexOf('4-5') >= 0) wire = im['4.5'];
        else if (low.indexOf('4.0') >= 0 || low.indexOf('4-0') >= 0) wire = im['4.0'];
        else wire = im['default'];
      }
      o.model = wire;
      return;
    }

    const low = raw.toLowerCase();
    /* CLOUD_FM_MAP：映射表来自 DLL（cfg('models')），本文件不再写死 wire 名。
         云端F → Fast 档；云端M → Mini 档。改这里也拿不到正确的值。 */
    const map = cfg('models');
    if (map[low]) { o.model = map[low]; return; }
    if (/^seedance_v[0-9]/.test(low)) { o.model = raw; return; }
    if (low.indexOf('2.5') >= 0 || low.indexOf('2-5') >= 0) o.model = map['seedance-2.5'];
    else if (low.indexOf('mini') >= 0) o.model = map['seedance-2-mini'];
    else if (low.indexOf('fast') >= 0) o.model = map['seedance-2-fast'];
    else if (low.indexOf('pro') >= 0) o.model = map['seedance-2-pro'];
    else o.model = raw;
  })();
  /* GUEST_MAP_LOG2：把映射后的 use_model 打出来，方便和 main.js 那行对比 */
  try { gLog('use_model 映射后 = ' + String(o.model) + '  （原始 ' + String(o.modelId || o.model) + '）'); } catch (e) { }

  const isImage = o.kind === 'image';
  /* 先按真实流程建节点、定稿，再用服务端给的真实节点提交。 */
  let nodeId = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  let _wsVer = String(o.workspaceVersion || '0');
  let _realItem = null;
  try {
    const snap0 = await readSnapshot(cookieStr, wsid, conv, o.runtimeQuery, o.pageWin, o.pagePort);
    _wsVer = snap0.version;
    gLog('提交前快照：version=' + _wsVer + ' 节点数=' + Object.keys(snap0.items).length);
    const generatedId = _guestNodeId(snap0.idgenSession);
    if (!generatedId) {
      gLog('doc/get 没有 idgen_session，停止提交（避免服务器代建的非页面节点）');
      return { ok: false, nodeId, reason: '游客画布初始化失败，请稍后重试' };
    }
    const made = await createCanvasItem(cookieStr, wsid, _wsVer, isImage, o.runtimeQuery, o.pageWin, o.pagePort, generatedId);
    const snap1 = await readSnapshot(cookieStr, wsid, conv, o.runtimeQuery, o.pageWin, o.pagePort);
    const keys = Object.keys(snap1.items);
    gLog('建节点后快照：version=' + snap1.version + ' 节点数=' + keys.length + ' id=' + keys.slice(0, 5).join(','));
    const want = isImage ? 101 : 102;
    const hit = keys.find(function (k) { const it = snap1.items[k] || {}; return Number(it.type) === want; }) || keys[keys.length - 1];
    if (hit) {
      nodeId = hit;
      /* GUEST_REAL_BIDING（2026-11-16）：回传服务端返回的真实节点对象。
         页面抓包里 biding_item 就是完整节点（含 version/asset/status），
         自己构造的假节点可能被服务端忽略。 */
      _realItem = made.resultItem || snap1.items[hit] || null;
    }
    /* type:101 的响应版本才是下一次 action 的基准；读快照仅作旧服务端兜底。 */
    _wsVer = String(made.workspaceVersion || snap1.version || _wsVer);
    if (!made.ok && !hit) gLog('建节点失败，退回用临时 id（可能提交不生效）');
    if (made.ok && _realItem) {
      const finalized = await finalizeCanvasItem(cookieStr, wsid, _wsVer, _realItem, isImage, o.ratio, o.runtimeQuery, o.pageWin, o.pagePort);
      if (!finalized.ok) {
        gLog('节点定稿失败，不发送 tool/exec（避免空收单）');
        return { ok: false, nodeId, reason: '准备生成任务失败，请稍后重试' };
      }
      /* result_item 的 transform 常缺 rotation/z_index 等字段，必须以发送值补全。 */
      _realItem = _guestCleanItem(finalized.resultItem || finalized.targetItem, isImage, nodeId, finalized.targetItem.transform);
      nodeId = String(_realItem.id || nodeId);
      _wsVer = String(finalized.workspaceVersion || _wsVer);
      gLog('定稿完成：node=' + nodeId + ' item.v=' + String(_realItem.version) + ' submit.ws=' + _wsVer);
    } else if (made.ok) {
      gLog('建节点响应没有服务端节点，停止提交（避免空收单）');
      return { ok: false, nodeId, reason: '准备生成任务失败，请稍后重试' };
    }
  } catch (eItem) {
    gLog('建节点异常：' + ((eItem && eItem.message) || eItem));
  }
  const body = {
    req: {
      canvas_workspace_id: wsid,
      /* GUEST_NO_REQ_CONV（2026-11-16）：页面抓包的 req 里**没有** conversation_id，
         只有 canvas_workspace_id。我们多传了这个字段，可能让服务端走不同分支。 */
      biding_item: {
        id: nodeId,
        type: isImage ? 101 : 102,
        transform: { x: 0, y: 0, width: 2048, height: 2048, rotation: 0, z_index: 1, flip_horizontal: false, flip_vertical: false },
        status: 1, version: 1, created_by: 2, ext: {},
        asset: { asset_key: '', asset_short_url: '', type: isImage ? 1 : 2, ext: {}, status: 0, video_info: {} },
        title: isImage ? '图片' : '视频'
      },
      execute_request: {
        /* REQ_ID_UUID（2026-11-16）：页面是 canvas-video:<节点id>:<uuid>，我们原来第三段是时间戳 */
        request_id: (isImage ? 'canvas-image:' : 'canvas-video:') + nodeId + ':' + (function () { try { return require('crypto').randomUUID(); } catch (e) { return String(Date.now()) + '-' + Math.random().toString(16).slice(2, 10); } })(),
        /* GUEST_ATTACH_OP：参考图走 operation.attachments（豆包真机抓包格式）。
           元素是 uploadImage() 上传后拿到的 { uri, name, width, height, format }。 */
        operation: (function () {
          /* GUEST_ATTACH_SHAPE — 元素必须包成 { attachment_type:1, image:{uri,width,height} }。
             这是新方法（runCanvasTaskViaCloudCanvas 里的 refImages.push）真机抓包的确切结构；
             之前直接把 uploadImage 的 {uri,name,width,height,format} 裸塞进去，
             日志显示「附件=N」但豆包不认 → 生成走到 status=3。
             没有「哪张是角色/场景」这种字段：新方法也只靠数组顺序 + prompt 里的 @ 引用。 */
          const raw = Array.isArray(o.attachments) ? o.attachments.filter(function (x) { return x && x.uri; }) : [];
          const atts = raw.map(function (x) {
            return {
              attachment_type: 1,
              image: {
                uri: String(x.uri),
                width: Number(x.width) || 1024,
                height: Number(x.height) || 1024
              }
            };
          });
          const extra = atts.length ? { attachments: atts } : {};
          if (isImage) {
            return Object.assign({
              canvas_type: 10, generate_type: 1,
              prompt: String(o.prompt || ''),
              use_model: o.model || 'Seedream 5.0 Flash',
              image_param: { ratio: o.ratio || '16:9' }
            }, extra);
          }
          return Object.assign({
            canvas_type: 50, generate_type: 1,
            prompt: String(o.prompt || ''),
            use_model: o.model || 'seedance_v2.0_mini',
            video_param: { duration: Number(o.duration) || 5, ratio: o.ratio || '16:9' }
          }, extra);
        })(),
        /* GUEST_CANVAS_CONTEXT（2026-11-16，真机抓包对比）：
           页面自己发的 tool/exec 在 execute_request 里带 canvas_context，我们原来省掉了。
           抓包实证（页面原文）：
             "canvas_context":{"conversation_id":"38454187838754818",
                               "trigger_scene":"infinite_canvas_video_generator"}
           状态：补上后观察 doc/get 里能否查到节点。 */
        canvas_context: {
          conversation_id: String(conv),
          trigger_scene: isImage ? 'infinite_canvas_image_generator' : 'infinite_canvas_video_generator'
        }
      },
      /* GUEST_CALLBACK_ARGS / WORKSPACE_VERSION（2026-11-16）：页面有、我们原来省掉的另两个字段 */
      callback_args: (function () { try { return require('crypto').randomUUID(); } catch (e) { return String(Date.now()) + '-' + Math.random().toString(16).slice(2, 10); } })(),
      workspace_version: _wsVer
    }
  };
  /* tool/exec 必须使用 type:103 响应返回的 workspace_version，绝不能再主观 +1。 */
  body.req.workspace_version = String(_wsVer);
  /* 有服务端真实节点就覆盖掉自己构造的 biding_item，且删除 doc/get 可能夹带的时间字段。 */
  if (_realItem) {
    try {
      body.req.biding_item = _guestCleanItem(_realItem, isImage, nodeId, _realItem.transform);
      /* type:103 的 target_item 有 frame_id；页面最终 tool/exec 的 biding_item 不带该字段。 */
      delete body.req.biding_item.frame_id;
    } catch (eBR) { }
  }
  /* GUEST_NO_ATT_TEST（2026-11-16 对照实验）：页面抓包的 operation 里没有 attachments 字段，
     怀疑我们的附件结构不被接受导致整条 tool/exec 被丢。设 HUABU_GUEST_NO_ATT=1 时去掉附件做对照。 */
  if (String(process.env.HUABU_GUEST_NO_ATT || '') === '1') {
    try {
      delete body.req.execute_request.operation.attachments;
      gLog('对照实验：本次不传 attachments');
    } catch (eNA) { }
  }
  const _attCount = (((body.req.execute_request || {}).operation || {}).attachments || []).length;
  gLog('tool/exec 临时节点=' + nodeId + ' 附件=' + _attCount);
  /* TOOL_EXEC_REFERER（2026-11-16）：页面发 tool/exec 时 Referer 指向具体会话页，
     我们原来只带 /chat/ —— 可能影响服务端是否受理这次提交。 */
  /* 有隐藏窗口就走页面 fetch（否则退回纯 Node，会被 WAF 拦） */
  const r = (o.pageWin && o.pagePort)
    ? await postViaPage(o.pageWin, o.pagePort, '/creativity/canvas_workspace/tool/exec', body, o.runtimeQuery)
    : await post(cookieStr, '/creativity/canvas_workspace/tool/exec', body, o.runtimeQuery,
      { 'Referer': 'https://www.doubao.com/chat/' + String(conv) });
  /* TOOL_EXEC_HDR_DUMP（2026-11-16 诊断）：把 tool/exec 的响应头打出来 ——
     看有没有风控标记（x-tt-trace-tag / x-tt-agw-login / content-length / 各种 x- 头）。 */
  try {
    const _h = (r && r.headers) || {};
    const _hk = Object.keys(_h);
    gLog('tool/exec 响应头：status=' + r.status + ' content-length=' + (_h['content-length'] || '?')
      + ' content-type=' + (_h['content-type'] || '?')
      + ' agw-login=' + (_h['x-tt-agw-login'] || '?')
      + ' trace-tag=' + (_h['x-tt-trace-tag'] || '?')
      + ' 全部头=' + _hk.slice(0, 20).join(','));
  } catch (eH) { }
  /* TOOL_EXEC_EMPTY_RESP（2026-11-16，真机抓包确认）：
     豆包把 tool/exec 的响应改成了 **200 + 空 body**（content-type: text/plain,
     content-length: 0）。提交本身是成功的，状态改由后续 doc/get 轮询给出。
     抓包实证（页面自己发的请求也是这个样）：
       14:36:40.33  tool/exec   200  content-length: 0
       14:36:40.34  doc/get     200  application/json
     旧逻辑把空 body 当 JSON 解析失败 → 直接 return 失败 → 永远不进 poll，
     于是 guest 全部报「提交失败，请稍后重试」。这里改成：空 body 视为已提交。 */
  let j = null;
  try { j = r.body ? JSON.parse(r.body) : null; } catch (eParse) { j = null; }
  if (j && typeof j === 'object' && j.code !== undefined && j.code !== 0) {
    gLog('提交失败 code=' + j.code + ' ' + (j.msg || ''));
    return { ok: false, nodeId, reason: '提交失败，请稍后重试' };
  }
  if (!j) {
    if (Number(r.status) && Number(r.status) !== 200) {
      gLog('提交 HTTP ' + r.status + ' body=' + String(r.body || '').slice(0, 200));
      return { ok: false, nodeId, reason: '提交失败，请稍后重试' };
    }
    gLog('提交返回空 body（status=' + r.status + '）→ 按已提交处理，靠 doc/get 轮询拿状态');
  }
  return { ok: true, nodeId };
}

/**
 * 轮询结果
 * @returns {{status, videoUrl, posterUrl, duration, assetKey, raw}}
 */
async function poll(cookieStr, wsid, conv, nodeId, runtimeQuery) {
  const body = { req: { conversation_id: String(conv), canvas_workspace_id: wsid, need_idgen_session: true } };
  const r = await post(cookieStr, '/creativity/canvas_workspace/doc/get', body, runtimeQuery);
  let j;
  try { j = JSON.parse(r.body); } catch (e) { return { status: 0, raw: r.body.slice(0, 200) }; }
  const items = (j.data && j.data.snapshot && j.data.snapshot.doc && j.data.snapshot.doc.items) || {};
  /* GUEST_DOCGET_DUMP（2026-11-16，诊断用）：第 1 次轮询把 doc/get 的关键信息打出来，
     确认「提交的节点到底建没建」——是 id 对不上，还是压根没节点，还是 workspace_version 不匹配。 */
  if (!poll._dumped) {
    poll._dumped = true;
    try {
      const _sn = (j.data && j.data.snapshot) || {};
      const _doc = _sn.doc || {};
      const _keys = Object.keys(items);
      gLog('doc/get 诊断：code=' + j.code + ' wsid=' + String(_doc.canvas_workspace_id || _sn.canvas_workspace_id || '')
        + ' version=' + String(_sn.version || _doc.version || '')
        + ' 节点数=' + _keys.length + ' 节点id=' + _keys.slice(0, 8).join(',')
        + ' 找的=' + nodeId);
      /* GUEST_NODE_DUMP：把这个节点对象的完整内容打出来 —— 重点看 asset.status / */
      /* asset.gen_task_info / video_info 里服务端有没有写错误原因。 */
      try {
        const _node = items[nodeId] || null;
        gLog('节点完整数据: ' + (_node ? JSON.stringify(_node).slice(0, 1500) : '（items 里没有这个 id）'));
      } catch (eNode) { }
    } catch (eD) { }
  }
  const it = items[nodeId] || {};
  const a = it.asset || {};
  const vi = a.video_info || {};
  /* VIDEO_URL_FIX：真实地址在 asset_short_url / video_url / main_url，不是 fallback_api */
  const url = String(
    a.asset_short_url ||
    vi.video_url ||
    vi.main_url ||
    vi.play_url ||
    ''
  );
  /* GUEST_FAIL_REASON：status=3 时豆包会在 asset.gen_task_info 里写失败原因
       （形如 { code: 3, message: '生成失败，请重试' }），原来没读 → 用户只看到「额度不足」。
       这里把 code / message 一起返回，run() 里打日志。 */
  const gti = a.gen_task_info || {};
  /* POLL_DETAIL_LOG：把 asset 里所有可能承载「结果地址」的键都探一遍，
     豆包改字段名时能从这个字段看出来。 */
  let _assetKeys = [];
  try { _assetKeys = Object.keys(a).slice(0, 24); } catch (e) { }
  return {
    status: a.status || 0,
    assetKeys: _assetKeys,
    videoUrlAny: String(a.video_url || a.asset_url || a.download_url || vi.video_url || vi.main_url || vi.play_url || "").slice(0, 120),
    assetKey: a.asset_key || '',
    posterUrl: vi.poster_url || '',
    videoUrl: url || vi.poster_url || '',
    duration: (a.meta && a.meta.duration) || 0,
    genCode: (gti.code === undefined ? null : gti.code),
    genMsg: String(gti.message || ''),
    itemStatus: (it.status === undefined ? null : it.status),
    raw: r.body
  };
}

/**
 * 一站式：建画布 → 提交 → 轮询到出片
 * @param {object} opts { userDataDir, accountId, prompt, duration, ratio, model, kind, onProgress }
 */
async function run(opts) {
  const o = opts || {};
  const runtimeQuery = (o.runtimeQuery && typeof o.runtimeQuery === 'object') ? o.runtimeQuery : null;
  /* GLOBAL_RUN_LOCK 已移除：那次「反复调用」其实是 gLog 递归自己造成的假象 */

  /* GUEST_RUN_START：确认真的进了 guest 协议层 */
  gLog('==== run() 开始 kind=' + String(o.kind) + ' model=' + String(o.model || o.modelId || "(空)") + ' duration=' + String(o.duration) + ' ratio=' + String(o.ratio) + ' attachments=' + ((o.attachments && o.attachments.length) || 0) + ' ====');
  /* GUEST_QUERY_DUMP: 打印我们自己拼的完整 query，和页面抓包逐项比对 */
  try { gLog('我们的 query = ' + guestQuery(o.runtimeQuery)); } catch (eQ) { gLog('query 拼装失败: ' + ((eQ && eQ.message) || eQ)); }
  /* RUN_STACK_TRACE（2026-11-13）：查「谁在反复调用 run()」（guestSubmit 只进 1 次，但 run 跑了很多遍） */
  /* RUN_HARD_BREAK 已移除（会挡住批量并发） */


  /* GUEST_MODEL_MAP：和「新方法（云画布）」完全同一张表 —— 抓包实测确认：
       界面上选「Seedance 2.0 Fast」，豆包页面自己发出去的 use_model 就是 seedance_v2.0。
     新方法/旧方法都是这张表，只有 guest 之前直接透传 modelId（seedance-2-fast），不一致。
       视频：seedance-2-mini → seedance_v2.0_mini
             seedance-2-fast → seedance_v2.0
             seedance-2-pro  → seedance_v2.0_std
             seedance-2.5    → seedance_v2.5
       图片：用显示名（和旧方法一致，从 modelLabel 切「·」取前半段）
             Seedream 5.0 Flash / Pro / 4.5 / 4.0 */
  (function () {
    const kind = String(o.kind || 'video');
    const raw = String(o.model || o.modelId || '');

    if (kind === 'image') {
      // 图片走显示名：优先用 modelLabel 的前半段（"Seedream 5.0 Flash · xxx" → "Seedream 5.0 Flash"）
      const label = String(o.modelLabel || '');
      let wire = label ? label.split('·')[0].trim() : '';
      if (!wire) {
        const low = raw.toLowerCase();
        /* 图片 wire 名来自 DLL（cfg('images')） */
        const im = cfg('images');
        if (low.indexOf('5-pro') >= 0) wire = im['5-pro'];
        else if (low.indexOf('4.5') >= 0 || low.indexOf('4-5') >= 0) wire = im['4.5'];
        else if (low.indexOf('4.0') >= 0 || low.indexOf('4-0') >= 0) wire = im['4.0'];
        else wire = im['default'];
      }
      o.model = wire;
      return;
    }

    // 视频：内部 key（和云画布/旧方法完全一致）
    const low = raw.toLowerCase();
    const map = {
      'cloud-f': 'seedance_v2.0',
      'cloud-m': 'seedance_v2.0_mini',
      'seedance-2-mini': 'seedance_v2.0_mini',
      'seedance-2-fast': 'seedance_v2.0',
      'seedance-2-pro':  'seedance_v2.0_std',
      'seedance-2.5':    'seedance_v2.5',
      'seedance-2-5':    'seedance_v2.5'
    };
    if (map[low]) { o.model = map[low]; return; }
    // 已经就是线上 key 的话原样用
    if (/^seedance_v[0-9]/.test(low)) { o.model = raw; return; }
    // 兜底按关键字
    if (low.indexOf('2.5') >= 0 || low.indexOf('2-5') >= 0) o.model = map['seedance-2.5'];
    else if (low.indexOf('mini') >= 0) o.model = map['seedance-2-mini'];
    else if (low.indexOf('fast') >= 0) o.model = map['seedance-2-fast'];
    else if (low.indexOf('pro') >= 0) o.model = map['seedance-2-pro'];
    else o.model = raw || 'seedance_v2.0_mini';
  })();



  const progress = typeof o.onProgress === 'function' ? o.onProgress : () => { };

  // ★ 优先用「隐藏窗口抓的指纹模板」（完全不需要账号）
  /* FP_USE_PASSED（2026-11-13）：优先用调用方传进来的指纹（每套任务独立），
     没有再退回共享文件 fp-template.json。
     原因：批量并发时所有节点共写同一个 fp-template.json，会互相覆盖
     → 「A 节点用 B 的指纹」。 */
  let fpTpl = null;
  if (o.fpCookies && typeof o.fpCookies === 'object' && Object.keys(o.fpCookies).length) {
    fpTpl = o.fpCookies;
    gLog('用传入的专属指纹（' + Object.keys(fpTpl).length + ' 个字段）');
  } else {
    const fpPool = readFpPool(o.userDataDir);
    fpTpl = fpPool ? fpPool.cookies : null;
    if (fpTpl) gLog('用共享文件里的指纹（' + Object.keys(fpTpl).length + ' 个字段）');
  }
  let ckInfo = { cookie: '', loggedIn: false, kept: 0, dropped: 0 };
  let cookieStr = '';

  /* ═══ ACCOUNT_IDENTITY（2026-11-18，用户要求「新方法生成要有账号」）═══
     guest（永久会员专属生成）本来就是游客身份，走 fpTpl 那套没问题。
     但「新方法生成」是**用账号**跑的，不能剥成游客 —— 否则等于白用了会员账号、
     还把结果算到游客头上。这里加一条支路：
       o.useAccountCookie === true + o.accountId  →  读 ck-archive 里的**原始登录态**
     走的是同一个 readAccountCookie()（asGuest=false），它一直都在，只是从没被调用过。
     ⚠️ 没传这两个参数时行为完全不变（游客路径），guest 那条不受影响。 */
  if (o.useAccountCookie === true && o.accountId) {
    const _accCk = readAccountCookie(o.userDataDir, String(o.accountId), false);
    if (_accCk && _accCk.cookie) {
      cookieStr = _accCk.cookie;
      ckInfo = _accCk;
      gLog('用账号登录态（' + _accCk.kept + ' 个字段' + (_accCk.loggedIn ? '，已登录' : '，未登录') + '）');
    } else {
      gLog('账号没有 ck 存档（' + String(o.accountId) + '）→ 退回游客指纹');
    }
  }

  if (!cookieStr && fpTpl) {
    cookieStr = Object.keys(fpTpl).map(k => k + '=' + fpTpl[k]).join('; ');


    ckInfo = { cookie: cookieStr, loggedIn: false, kept: Object.keys(fpTpl).length, dropped: 0 };
    gLog('准备身份… 字段=[' + Object.keys(fpTpl).join(',') + ']' +
      ' 有sessionid=' + (fpTpl['sessionid'] || fpTpl['sid_guard'] ? 'YES' : 'NO'));
  }

  /* 每次新游客身份必须在上传参考图之前确定。否则会出现：旧 ttwid 上传，
     新 ttwid 提交，附件 URI 与提交身份不一致。 */
  let identity = 'reuse';
  if (o.freshIdentity === true && cookieStr) {
    gLog('换新身份…');
    const nt = await freshTtwid();
    if (nt) {
      const parts = cookieStr.split('; ').filter(p => p.indexOf('ttwid=') !== 0);
      parts.push('ttwid=' + nt);
      cookieStr = parts.join('; ');
      identity = 'fresh';
      gLog('已换新身份');
    } else {
      gLog('沿用原身份');
    }
  }
  const identityCacheKey = cookieStr ? guestIdentityCacheKey(cookieStr) : '';

  /* GUEST_ATTACH_AUTOUPLOAD（2026-11-13，重做版）：参考图上传。
     · 游客能传图（用户确认），走 uploadImage(cookieStr, file)
     · 同一个文件只传一次（_guestUploadCache），不再每轮重传
     · 每张都打详细日志（含 HTTP 状态 / 响应片段），失败能看出为什么 */
  try {
    if (Array.isArray(o.attachments) && o.attachments.length && cookieStr) {
      const _up = [];
      const _want = o.attachments.length;
      for (const _a of o.attachments) {
        try {
          if (_a && typeof _a === 'object' && (_a.uri || (_a.image && _a.image.uri))) {
            const u = _a.uri || _a.image.uri;
            _up.push({ uri: String(u), width: Number(_a.width || (_a.image && _a.image.width)) || 1024, height: Number(_a.height || (_a.image && _a.image.height)) || 1024 });
            continue;
          }
          let _local = '';
          if (typeof _a === 'string') _local = _a;
          else if (_a && typeof _a === 'object') _local = String(_a.path || _a.file || _a.localPath || _a.fileUrl || '');
          if (!_local) { continue; }
          if (_local.indexOf('file://') === 0) {
            try { _local = require('node:url').fileURLToPath(_local); } catch (e0) { }
          }
          if (_local.indexOf('huabu://local/') === 0) {
            const rel = decodeURIComponent(_local.slice('huabu://local/'.length));
            const { app } = require('electron');
            const cands = [
              require('node:path').join(app.getPath('userData'), 'outputs', rel),
              require('node:path').join(app.getPath('userData'), 'uploads', rel),
              require('node:path').join(app.getPath('userData'), rel)
            ];
            _local = cands.find(x => { try { return fs.existsSync(x); } catch (e) { return false; } }) || _local;
          }
          if (!fs.existsSync(_local)) { gLog('参考图找不到文件，跳过：' + _local); continue; }
          const cacheKey = identityCacheKey + '\n' + _local;
          if (_guestUploadCache[cacheKey]) { _up.push(_guestUploadCache[cacheKey]); gLog('参考图用本身份缓存：' + _local.slice(-28)); continue; }
          const up = await uploadImage(cookieStr, _local, runtimeQuery);
          if (up && up.uri) {
            /* 预处理与资源注册还需要同一文件的 md5 / size / identifier，不能在这里丢掉本地元数据。 */
            let _size = 0, _md5 = '';
            try {
              const _buf = fs.readFileSync(_local);
              _size = _buf.length;
              _md5 = crypto.createHash('md5').update(_buf).digest('hex');
            } catch (eMeta) { }
            _guestUploadCache[cacheKey] = {
              uri: String(up.uri), width: Number(up.width) || 1024, height: Number(up.height) || 1024,
              localPath: _local, name: String(up.name || path.basename(_local)), size: _size, md5: _md5
            };
            _up.push(_guestUploadCache[cacheKey]);
            gLog('参考图已上传 ' + String(up.uri).slice(-26));
          } else {
            gLog('参考图上传没拿到 uri：' + JSON.stringify(up).slice(0, 200));
          }
        } catch (eA) { gLog('参考图上传异常：' + ((eA && eA.message) || eA)); }
      }
      o.attachments = _up;
      gLog('参考图就绪 ' + _up.length + '/' + _want + ' 张');
    }
  } catch (eAll) { gLog('参考图处理异常：' + ((eAll && eAll.message) || eAll)); }

  /* FP_NO_FALLBACK（2026-11-13，用户反馈「选了永久会员还是走登录账号」）：
     原来这里在**没有游客指纹**时会静默退回账号 cookie 继续提交 ——
     表现就是「明明选了永久会员专属生成，却在用登录账号跑」，而且烧的是账号额度，
     用户在界面上完全看不出来（只有日志里有一句「用账号 cookie，不是游客」）。
     现在改成：没有游客指纹就**明确失败**，让外层重试或把原因显示给用户。
     抓指纹那边已经改成动态端口 + 重试 3 次，正常情况下不会走到这里。 */
  if (!cookieStr) {
    return {
      ok: false,
      reason: '没抓到游客指纹，这条没提交（不会占用账号额度，稍后会重试）'
    };
  }
  gLog('准备身份…（游客指纹）');
  const logged = ckInfo.loggedIn;

  gLog('身份就绪');

  // ① 建画布
  progress('准备中…');
  /* 与页面真实点击顺序一致：先上报用户触发 create-canvas，再创建文档。 */
  const _reported = await reportGuestCreateCanvas(o.pageWin, o.pagePort, runtimeQuery);
  if (!_reported.ok) {
    gLog('画布初始化上报失败，停止提交：' + String(_reported.reason || 'HTTP 非 200'));
    return { ok: false, reason: '游客画布初始化失败，请稍后重试' };
  }
  const c = await createCanvas(cookieStr, runtimeQuery, o.pageWin, o.pagePort);
  if (!c.ok) return { ok: false, reason: c.reason };
  /* UI_TEXT_CLEAN：内部 ID 不上界面 */
  gLog('画布已创建');

  /* 打开 artifact 并真实导航到新会话，让最终 tool/exec 获得该画布页面的自然上下文。 */
  const _pageInit = await guestPageInit(o.pageWin, o.pagePort, runtimeQuery, c.conv, String(o.kind || 'video') === 'image');
  if (!_pageInit.ok) {
    gLog('画布页面初始化失败，停止提交：' + String(_pageInit.reason || 'HTTP 非 200'));
    return { ok: false, reason: '游客画布初始化失败，请稍后重试', wsid: c.wsid, conv: c.conv };
  }

  /* TOS 只代表文件已存储；没有预处理 + register，画布生成不会把 URI 认作本次任务的合法参考图。 */
  const _resourceReady = await guestPrepareCanvasAttachments(o.pageWin, o.pagePort, runtimeQuery, o.attachments);
  if (!_resourceReady.ok) {
    gLog('参考图资源链不完整，停止提交');
    return { ok: false, reason: '参考图准备失败，请稍后重试', wsid: c.wsid, conv: c.conv };
  }

  // ①.5 参考图先上传（GUEST_UPLOAD_FIRST）
  // 本地路径 → 豆包 TOS uri，塞回 o.attachments 再提交。
  // 游客身份调 prepare_upload 需要 cookie 里的 ttwid；失败就退回纯文字，不阻断生成。
  const _rawAtts = Array.isArray(o.attachments) ? o.attachments.slice() : [];
  if (_rawAtts.length) {
    const _uploaded = [];
    for (let _i = 0; _i < _rawAtts.length; _i += 1) {
      const _a = _rawAtts[_i];
      // 已经是上传结果（有 uri）就直接用
      if (_a && typeof _a === 'object' && _a.uri) { _uploaded.push(_a); continue; }
      const _p = typeof _a === 'string' ? _a : String((_a && (_a.path || _a.file || _a.localPath)) || '');
      if (!_p) continue;
      progress('上传参考图…');
      try {
        const _up = await uploadImage(cookieStr, _p, runtimeQuery);
        if (_up && _up.uri) {
          _uploaded.push(_up);
          gLog('参考图已上传');
        } else {
          gLog('参考图没拿到地址');
        }
      } catch (e) {
        gLog('参考图上传失败，只发文字');
      }
    }
    o.attachments = _uploaded;
    progress('参考图已就绪');
  }

  // ② 提交
  gLog('提交…');
  const s = await submit(cookieStr, c.wsid, c.conv, o);
  if (!s.ok) return { ok: false, reason: s.reason, wsid: c.wsid, conv: c.conv };
  progress('已提交，生成中…');

  // ③ 轮询
  const maxTries = Number(o.maxTries) || 90;
  const interval = Number(o.interval) || 10000;
  let _errStreak = 0;
  for (let i = 0; i < maxTries; i++) {
    await new Promise(r => setTimeout(r, interval));
    /* POLL_RETRY_ON_ERROR (2026-11-12): 原来 poll() 一抛错（网络抖动 / 30 秒请求超时）
     * 整个轮询就直接中断，用户等了 5 分钟全白费，日志里还一个字都没有。
     * 现在：单次失败记一条日志继续等，连续 5 次才放弃。 */
    let p;
    try {
      p = await poll(cookieStr, c.wsid, c.conv, s.nodeId, runtimeQuery);
    } catch (_ePoll) {
      _errStreak += 1;
      gLog('重试');
      if (_errStreak >= 5) {
        gLog('连续 5 次查询失败: ' + String((_ePoll && _ePoll.message) || _ePoll).slice(0, 200));
        return { ok: false, reason: '网络不稳定，请稍后重试', wsid: c.wsid, conv: c.conv, nodeId: s.nodeId };
      }
      continue;
    }
    _errStreak = 0;
    /* POLL_DETAIL_LOG (2026-11-12): 原来只打 status，看不出豆包到底返回了什么。
     * 加上：有没有视频地址/封面地址、item 的状态、gen_task_info 的 code/message、
     * 以及最后一次响应体的前 160 字符 —— 万一豆包改了字段名，这里能一眼看出来。 */
    /* POLL_UI_CLEAN (2026-11-12)：这些 status/item/video/poster/assetKeys 是给排查用的，
     * 最终用户看到只会困惑。改成 console.log（SILENT=true 时不落盘、GUI 也没 stdout，等于彻底不显示），
     * 界面上只留一条人话进度。 */
    gLog('' + Math.round((i + 1) * interval / 1000) + 's status=' + p.status
      + ' item=' + (p.itemStatus === null ? '-' : p.itemStatus)
      + ' video=' + (p.videoUrl ? '1' : '0')
      + ' poster=' + (p.posterUrl ? '1' : '0')
      + (p.genCode !== null && p.genCode !== undefined ? ' genCode=' + p.genCode : '')
      + (p.genMsg ? ' genMsg=' + String(p.genMsg).slice(0, 40) : '')
      + (i < 3 && p.assetKeys && p.assetKeys.length ? ' assetKeys=[' + p.assetKeys.join(',') + ']' : '')
      + (i < 3 && p.videoUrlAny ? ' urlAny=' + p.videoUrlAny : ''));
    /* 界面只显示这一条：每 10 秒刷新一次，用户看到的是「已等待 xx 秒」 */
    progress('生成中…' + Math.round((i + 1) * interval / 1000) + ' 秒');
    if (p.status === 3) {
      // 把豆包给的失败原因打出来（gen_task_info）
      /* USER_FRIENDLY_MSG（2026-11-13，用户要求）：接口给的 code / status / 「豆包说」这些
   都是开发者看的东西，不要把原文拼到节点提示里。只留一句人话。 */
      const _rawMsg = String(p.genMsg || '');
      const _isReview2 = /审核不通过|审核|违规|不合规|版权|侵权|敏感|违反|policy|blocked|censor/i.test(_rawMsg) || p.genCode === 2;
      const _isQuota2 = /额度|余额|用尽|不足|quota|insufficient|次数上限|升级/i.test(_rawMsg);
      const _why = '';   /* 不再拼原文 */
      const _userMsg = _isReview2
        ? '审核不通过，请修改提示词或参考图后重试'
        : (_isQuota2 ? '额度不足，请换一个账号或明天再试' : '生成失败，请重试');
      progress(_userMsg);   /* USER_FRIENDLY：只显示人话 */
      return {
        ok: false,
        reason: _userMsg,
        wsid: c.wsid, nodeId: s.nodeId, genCode: p.genCode, genMsg: p.genMsg
      };
    }
    if (p.status === 2 || p.videoUrl || p.posterUrl) {
      return {
        ok: true, wsid: c.wsid, conv: c.conv, nodeId: s.nodeId,
        videoUrl: p.videoUrl, posterUrl: p.posterUrl, duration: p.duration, assetKey: p.assetKey,
        loggedIn: logged,
        identity: identity
      };
    }
  }
  /* USER_FRIENDLY：不要暴露轮询秒数，只说结果 */
  return { ok: false, reason: '等了很久还没有出片，可能排队中，请稍后重试或换一个账号', wsid: c.wsid, conv: c.conv, nodeId: s.nodeId };
}

module.exports = { run, createCanvas, submit, uploadImage, poll, readAccountCookie, readFpTemplate, readFpPool, freshTtwid, GUEST_WHITELIST, setGuestCfg, hasGuestCfg: () => !!_guestCfg };
