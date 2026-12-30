'use strict';
/**
 * 永久会员专属生成 —— 走授权服务器中转
 *
 * 为什么单独一个文件、不走 license.js：
 *   license.js 是混淆过的单行文件（1.6MB），改不了。这个文件自己读 token、
 *   自己发请求，不依赖它的任何内部实现；地址也复用它的 endpoints.js，
 *   所以服务器换地址时两边一起变，不用改两处。
 *
 * 为什么不让客户端直接打生成服务：
 *   地址和 Key 一旦下发到客户端，解 asar / 抓包就拿到了 → 谁都能白嫖。
 *   走服务器之后：有效期、每日额度、频率、并发、参数白名单全在服务器上判定，
 *   下游地址与 Key 只存在服务器的 ls_settings 里，客户端永远看不到。
 *
 * 数据流：
 *   submitTask()  → POST api.php?action=guestTask        → { taskId }
 *   taskStatus()  → POST api.php?action=guestTaskStatus  → { state, videoUrl, ... }
 * 参考图：传的是「豆包 TOS 原图 uri」（tos-cn-i-xxx/xxx.png），
 *   由客户端的 uploadImage 上传拿到，下游能零拷贝直接用，不用再下载重传。
 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

let _dataDir = '';
let _apiUrl = '';
let _log = () => { };

/** 注入运行环境（main.js 启动时调一次） */
function init(opts) {
  const o = opts || {};
  _dataDir = String(o.dataDir || '');
  if (typeof o.log === 'function') _log = o.log;
  if (o.apiUrl) {
    _apiUrl = String(o.apiUrl);
  } else {
    try { _apiUrl = String(require('./endpoints.js').resolve('api') || ''); } catch (e) { _apiUrl = ''; }
  }
  return { ok: !!_apiUrl, apiUrl: _apiUrl };
}

/** 从 data/license.json 读 token（只读，不动 tag —— 改了会被 license.js 判篡改） */
function readToken() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(_dataDir, 'license.json'), 'utf8'));
    return String((j.data || {}).token || '');
  } catch (e) {
    return '';
  }
}

/**
 * 调授权服务器
 * @returns {Promise<{ok:boolean, message?:string, [k:string]:any}>}
 */
function call(action, params) {
  return new Promise(resolve => {
    const token = readToken();
    if (!token) return resolve({ ok: false, message: '还没登录授权账号，请先登录' });

    let apiUrl = _apiUrl;
    if (!apiUrl) {
      try { apiUrl = String(require('./endpoints.js').resolve('api') || ''); } catch (e) { apiUrl = ''; }
    }
    if (!apiUrl) return resolve({ ok: false, message: '拿不到服务器地址，客户端文件可能不完整' });

    let u;
    try { u = new URL(apiUrl); } catch (e) { return resolve({ ok: false, message: '服务器地址格式不对' }); }

    const body = JSON.stringify(Object.assign({ action, token }, params));
    /* WIRE_LOG（2026-11-27）：把发给授权服务器的原文打出来（token 打码），
       用来核对附件参数到底传没传对。 */
    if (String(action) === 'guestTask') {
      try {
        _log('[guest] → 服务器请求原文: ' + String(body).replace(/"token":"[^"]*"/, '"token":"***"'));
      } catch (eW) { }
    }
    const mod = u.protocol === 'https:' ? https : http;
    const reqPath = u.pathname + (u.search || '');

    const req = mod.request({
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: reqPath,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'user-agent': 'CanvasDeskGuest/1.0'
      }
    }, res => {
      let d = '';
      res.setEncoding('utf8');
      res.on('data', c => d += c);
      res.on('end', () => {
        let j;
        try { j = JSON.parse(d); }
        catch (e) {
          _log('[guest-api] ' + action + ' 返回不是 JSON（HTTP ' + res.statusCode + '）：' + d.slice(0, 120));
          return resolve({ ok: false, message: '服务器返回异常（HTTP ' + res.statusCode + '）' });
        }
        /* UNWRAP_DATA（2026-11-24 真机踩到）：
           授权服务器的统一回包是 { ok, code, message, data, ts, nonce, sign }，
           业务字段全在 data 里。客户端要的是 taskId / state / videoUrl，
           所以这里把 data 摊平到顶层，调用方直接用 res.taskId 就行。
           —— 第一版忘了摊平，日志打出来就是「已提交到服务器 taskId= 今日 undefined」，
              然后拿空 taskId 去轮询，白转两小时。 */
        if (j && j.ok === true && j.data && typeof j.data === 'object' && !Array.isArray(j.data)) {
          return resolve(Object.assign({}, j.data, {
            ok: true,
            code: j.code || 0,
            message: j.message || ''
          }));
        }
        resolve(j || { ok: false, message: '空响应' });
      });
    });

    req.on('error', e => {
      _log('[guest-api] ' + action + ' 网络错误：' + String((e && e.message) || e));
      resolve({ ok: false, message: '连不上服务器：' + String((e && e.message) || e).slice(0, 80) });
    });
    req.setTimeout(35 * 1000, () => {
      try { req.destroy(); } catch (e) { }
      resolve({ ok: false, message: '服务器响应超时' });
    });

    req.write(body);
    req.end();
  });
}

/**
 * 提交一次生成
 * @param {object} o
 *   prompt    提示词（必填）
 *   ratio     16:9 / 9:16 / 1:1 / 4:3 / 3:4 / 21:9（服务器会兜底）
 *   duration  秒（服务器夹到 4~15）
 *   images    豆包 TOS uri 数组（tos-cn-i-xxx/xxx.png），没有就传空数组
 */
async function submitTask(o) {
  const opt = o || {};
  const imgs = Array.isArray(opt.images) ? opt.images.filter(Boolean).map(String) : [];
  /* RH_CHANNEL（2026-11-25）：云端F / 云端M 是两条下游通道，由服务器按 model 决定派哪边。
     客户端只报「我选的是哪个档」，具体地址和 Key 永远不下发。 */
  const model = String(opt.model || '')['trim']();
  const resolution = String(opt.resolution || '')['trim']();
  /* GUEST_ATTS（2026-11-27）：云端F 也带附件元数据（uri + 宽高）。 */
  const atts = (Array.isArray(opt.attachments) ? opt.attachments : [])
    .filter(x => x && x.uri)
    .map(x => ({ uri: String(x.uri) }));

  return call('guestTask', {
    prompt: String(opt.prompt || ''),
    ratio: String(opt.ratio || '16:9'),
    duration: Number(opt.duration) || 5,
    images: imgs,
    attachments: atts,
    /* IMG_HOST：云端M 的图字节（base64 JPEG），服务器落盘后给下游自己的地址 */
    imageData: Array.isArray(opt.imageData) ? opt.imageData.filter(Boolean).map(String) : [],
    model: model,
    resolution: resolution
  });
}

/** 查一次状态 */
async function taskStatus(taskId) {
  return call('guestTaskStatus', { taskId: String(taskId || '') });
}

/** 服务器配置是否就绪（后台有没有填下游地址/Key）—— 用来在界面上给个明确提示 */
async function ping() {
  return call('guestQuota', {});
}

module.exports = { init, submitTask, taskStatus, ping, readToken };
