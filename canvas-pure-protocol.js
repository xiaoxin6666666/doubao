/* ═══════════════════════════════════════════════════════════════════════════
   canvas-pure-protocol.js —— 「新方法生成」纯协议实现（2026-11-18）
   ═══════════════════════════════════════════════════════════════════════════

   背景（用户要求）：
     原来的「新方法生成」要开一个后台 WebView2 窗口、在页面里 executeJavaScript 发请求。
     有些用户环境页面加载慢/卡住不动 → 整个任务卡死。
     所以改成**纯 HTTP**：不开窗口、不碰 CDP、不点页面。

   全部实测数据来自 2026-11-18 豆包桌面端抓包（D:\ls2\doubao-desktop-nm.log）：

     ① POST /creativity/canvas_workspace/doc/create        建画布
     ② POST /creativity/canvas_workspace/doc/actions        建节点 (type=101)
     ③ POST /creativity/canvas_workspace/doc/actions        更新节点 (type=103)
     ④ POST /creativity/canvas_workspace/tool/exec          提交生成
     ⑤ POST /creativity/canvas_workspace/doc/get  轮询      拿结果

   参考图上传（同样实测）：
     a. POST /alice/resource/prepare_upload                 拿 imagex 的 STS 凭证
     b. GET  /top/v1?Action=ApplyImageUpload  (SigV4 签名)  拿 StoreUri + UploadHosts + Auth + SessionKey
     c. PUT  https://<UploadHost>/<StoreUri>?uploadID=..&partNumber=1   传二进制
     d. POST /top/v1?Action=CommitImageUpload (SigV4 签名)  确认

   ⚠️ 最关键的坑（实测对比得出的唯一根因）：
     **必须用桌面端参数**。网页端参数（aid=497858）建画布/建节点都成功，
     但 tool/exec 返回 **200 + 空 body**（静默拒绝），节点 asset.status 永远是 undefined。
     换成桌面端参数（aid=582478 + doubao_device_platform=desktop + pc_version=2.35.12
     + UA 带 SamanthaDoubao/2.35.12 + Referer chrome://doubao-chat/）后，
     tool/exec 返回 1215 字节 JSON（带 task_id），约 100 秒后 status=2 出片。

   ═══════════════════════════════════════════════════════════════════════════ */

const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

/* ── 桌面端设备参数（照抓包 #370，一个字不要改） ── */
const DESKTOP_AID = '582478';
const DESKTOP_PC_VERSION = '2.35.12';
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36 SamanthaDoubao/2.35.12';
const DESKTOP_REFERER = 'chrome://doubao-chat/';

/* ── 模型映射（与 main.js 画布钩子里的那张表保持一致，别另立山头） ── */
const MODEL_WIRE_MAP = {
  'seedance-2-mini': 'seedance_v2.0_mini',
  'seedance-2-fast': 'seedance_v2.0',
  'seedance-2-pro': 'seedance_v2.0_std',
  'seedance-2.5': 'seedance_v2.5',
  'seedance-2.5-flash': 'seedance_v2.5_flash',
  'seedream-4.5': 'seedream_4.5',
  'seedream-5.0-flash': 'Seedream 5.0 Flash'
};
function wireModel(m) {
  const k = String(m || '');
  return MODEL_WIRE_MAP[k] || k || 'seedance_v2.0_mini';
}
function modelDurationCap(wire) {
  return (wire === 'seedance_v2.5' || wire === 'seedance_v2.5_flash') ? 30 : 15;
}

/* ── 日志（外部可注入） ── */
let _log = () => { };
function setLogger(fn) { if (typeof fn === 'function') _log = fn; }

/* ═══════════════════ 账号身份 ═══════════════════ */

/**
 * 从 ck-archive 读账号 cookie + 网页端设备标识
 * @returns {{ok:boolean, cookie?:string, webId?:string, deviceId?:string, reason?:string}}
 */
function readAccountIdentity(userDataDir, accountId) {
  try {
    const dir = path.join(userDataDir, 'ck-archive');
    if (!fs.existsSync(dir)) return { ok: false, reason: 'ck-archive 目录不存在' };
    const files = fs.readdirSync(dir)
      .filter(f => /^doubao-/.test(f) && f.indexOf(String(accountId)) >= 0);
    if (!files.length) return { ok: false, reason: '这个账号没有登录存档（ck），先在软件里登录一次' };

    const j = JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8'));
    const cs = Array.isArray(j.cookies) ? j.cookies : [];
    if (!cs.length) return { ok: false, reason: 'ck 存档里没有 cookie' };

    const map = {};
    cs.forEach(c => { if (c && c.name) map[c.name] = c.value; });
    if (!map['sessionid'] && !map['sessionid_ss']) {
      return { ok: false, reason: 'ck 存档里没有登录态（sessionid），这个号需要重新登录' };
    }

    const st = j.storage || {};
    let webId = '';
    try {
      const raw = st['samantha_web_web_id'];
      if (raw) webId = String((typeof raw === 'string' ? JSON.parse(raw) : raw).web_id || '');
    } catch (e) { }
    const deviceId = webId || String(st['__msuuid__'] || '') || '';

    return {
      ok: true,
      cookie: Object.keys(map).map(k => k + '=' + map[k]).join('; '),
      webId,
      deviceId,
      cookieCount: cs.length
    };
  } catch (e) {
    return { ok: false, reason: '读 ck 存档失败: ' + String((e && e.message) || e) };
  }
}

/* ═══════════════════ HTTP 基础 ═══════════════════ */

/* DUAL_PROFILE（2026-11-29）：两套请求档案，同一账号哪套能过就用哪套。
   实测：有的号网页档案能过、有的号桌面档案（aid=582478）才能过，So 两个都试。
     web     : aid=497858 / doubao_device_platform=web / web_platform=browser
               / tea_uuid=web_id / pc_version=3.47.4      ← 跟真实页面一致
     desktop : aid=582478 / doubao_device_platform=desktop / web_platform=desktop
               / tea_uuid=device_id / pc_version=2.35.12  ← 跟桌面版客户端一致 */
let _qProfile = 'web';
function setQueryProfile(p) { _qProfile = (p === 'desktop') ? 'desktop' : 'web'; }
function currentQueryProfile() { return _qProfile; }

function buildQuery(ident) {
  const isWeb = (_qProfile !== 'desktop');
  const _aid = isWeb ? '497858' : '582478';
  const _pcv = isWeb ? '3.47.4' : '2.35.12';
  return [
    'version_code=20800', 'language=zh', 'device_platform=web',
    'doubao_device_platform=' + (isWeb ? 'web' : 'desktop'),
    'os=windows',
    'aid=' + _aid, 'real_aid=' + _aid,
    'pkg_type=release_version',
    'device_id=' + ident.deviceId,
    'pc_version=' + _pcv,
    'doubao_pc_version=' + _pcv,
    'web_id=' + ident.webId,
    'tea_uuid=' + (isWeb ? ident.webId : ident.deviceId),
    'region=CN', 'sys_region=CN',
    'samantha_web=1', 'web_platform=' + (isWeb ? 'browser' : 'desktop'), 'use-olympus-account=1',
    /* DESKTOP_ALIGN_1127：11-27 桌面版 2.37.16 抓包还有这几个字段 */
    /* MSTOKEN_INJECT（2026-11-27 诊断）：豆包提交（tool/exec）会校验 msToken，
       缺了就被网关静默丢弃（200 空 body）。msToken 是 bdms SDK 运行时生成的，不落盘，
       所以先用环境变量注入一个做对照实验：
         set HUABU_MSTOKEN=<token>   然后提交一次
       验证「拿到的 msToken 通不通用」，再决定要不要把生成逻辑做进来。 */
    ...(String(process.env.HUABU_MSTOKEN || '') ? ['msToken=' + encodeURIComponent(String(process.env.HUABU_MSTOKEN))] : []),
    /* ABOGUS_PARAM（2026-11-27 实测）：豆包的边缘风控只检查「URL 里有没有 a_bogus 这个参数」，
       值不校验 —— 实测随机 188 字符、甚至空值都能过；把参数删掉才会被拦
       （现象：200 + text/plain + 空 body + 没有 x-tt-agw-login）。
       所以这里带一个随机值，形状跟页面一致，将来真校验了也方便替换成真实签名。 */
    'a_bogus=' + (function () {
      try {
        const cs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
        const b = require('crypto').randomBytes(188);
        let out = '';
        for (let i = 0; i < 188; i += 1) out += cs[b[i] % cs.length];
        return out;
      } catch (e) { return ''; }
    })(),
    /* PAGE_SHAPE_1129（2026-11-29 实测）：豆包现在会拦「声称自己是桌面端」的请求——
       带上 os/client_platform/chromium_version/channel/runtime/runtime_version 这 5 个
       桌面参数时，tool/exec 稳定被丢（200 + text/plain + 空 body，三台账号都一样）；
       换成页面形状（去掉这 5 个、补上 web_tab_id）后立刻能提交。
       11-27 那版带桌面参数还能过，是这两天变的。 */
    'web_tab_id=' + (function () {
      try { return require('crypto').randomUUID(); } catch (e) { return 'x'; }
    })()
  ]
    /* FULL_DESKTOP_PROFILE（2026-11-29）：desktop 档案要是「完整桌面形状」——
       少一个字段就既不像页面也不像桌面端，反而更容易被丢。 */
    .concat(isWeb ? [] : [
      'client_platform=pc_client',
      'chromium_version=147.0.7727.149',
      'channel=win', 'runtime=web', 'runtime_version=3.47.0'
    ])
    .join('&');
}

function baseHeaders(ident) {
  return {
    'Accept': 'application/json, text/plain, */*',
    'Agw-Js-Conv': 'str',
    'Cookie': ident.cookie,
    'User-Agent': DESKTOP_UA,
    'sec-ch-ua': '"Chromium";v="147", "Not.A/Brand";v="8"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    /* FULL_DESKTOP_PROFILE：desktop 档案带上这 4 个 SDK 头（跟桌面版客户端一致） */
    ...((_qProfile === 'desktop') ? {
      'x-lgw-req-sdk-type': '3',
      'x-net-sdk-domain-dispatch': '1',
      'x-request-id': (function () { try { return require('crypto').randomUUID(); } catch (e) { return String(Date.now()); } })(),
      'x-ttnet-bypass-decompression': '1'
    } : {}),
    'Referer': DESKTOP_REFERER
  };
}

function rawRequest(opts, bodyBuf, timeoutMs) {
  return new Promise(resolve => {
    let done = false;
    const fin = v => { if (!done) { done = true; resolve(v); } };
    const r = https.request(opts, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) { }
        /* RAWREQ_HDRS（2026-11-27）：原来没把响应头带出来，诊断时分不清
           「网关没认登录态」还是「body 被拒」。补上。 */
        fin({ status: res.statusCode, raw: d, json: j, headers: res.headers || {} });
      });
    });
    r.on('error', e => fin({ status: 0, raw: '', err: String((e && e.message) || e) }));
    r.setTimeout(timeoutMs || 30000, () => { try { r.destroy(); } catch (e) { } fin({ status: 0, raw: '', err: 'timeout' }); });
    if (bodyBuf) r.write(bodyBuf);
    r.end();
  });
}

/**
 * 调豆包业务接口（自动带桌面端参数）
 */
let _lastExecOk = null;   /* EXEC_DUMP：最近一次成功的 tool/exec 样本 */

function callApi(ident, pathname, bodyObj, timeoutMs) {
  const body = JSON.stringify(bodyObj || {});
  const _path = pathname + '?' + buildQuery(ident);
  const _p = rawRequest({
    hostname: 'www.doubao.com', port: 443,
    path: _path,
    method: 'POST',
    headers: Object.assign(baseHeaders(ident), {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body)
    })
  }, body, timeoutMs);
  /* EXEC_DUMP：把请求原文挂到结果上，失败时能整条留档比对 */
  return _p.then(function (r) {
    if (r && typeof r === 'object') { r.reqUrl = _path; r.reqBody = body; }
    return r;
  });
}

/* ═══════════════════ AWS SigV4（imagex 上传用） ═══════════════════ */

const hmacSha256 = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const sha256hex = d => crypto.createHash('sha256').update(d).digest('hex');

function signV4(method, host, pathname, queryStr, bodyBuf, tok, service, region) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.[0-9]{3}/, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256hex(bodyBuf || '');

  const h = {
    'host': host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    'x-amz-security-token': tok.session_token
  };

  const qPairs = String(queryStr || '').split('&').filter(Boolean).map(s => {
    const i = s.indexOf('=');
    return [s.slice(0, i), s.slice(i + 1)];
  }).sort((a, b) => (a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0)));
  const canonQuery = qPairs.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');

  const keys = Object.keys(h).sort();
  const signedHeaders = keys.join(';');
  const canonHeaders = keys.map(k => k + ':' + String(h[k]).trim()).join('\n') + '\n';

  const canonReq = [method.toUpperCase(), pathname, canonQuery, canonHeaders, signedHeaders, payloadHash].join('\n');
  const scope = dateStamp + '/' + region + '/' + service + '/aws4_request';
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonReq)].join('\n');

  let k = hmacSha256('AWS4' + tok.secret_key, dateStamp);
  k = hmacSha256(k, region);
  k = hmacSha256(k, service);
  k = hmacSha256(k, 'aws4_request');
  const sig = crypto.createHmac('sha256', k).update(stringToSign).digest('hex');

  return Object.assign({}, h, {
    'Authorization': 'AWS4-HMAC-SHA256 Credential=' + tok.access_key + '/' + scope
      + ', SignedHeaders=' + signedHeaders + ', Signature=' + sig
  });
}

/* ═══════════════════ 参考图上传 ═══════════════════ */

/**
 * 上传一张图，返回 { ok, uri, width, height, size, md5 }
 * uri 就是 tool/exec 里 attachments[].image.uri 要的值
 */
async function uploadImage(ident, filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return { ok: false, reason: '文件不存在: ' + filePath };
    const buf = fs.readFileSync(filePath);
    const md5 = crypto.createHash('md5').update(buf).digest('hex');
    const ext = (path.extname(filePath) || '.png').toLowerCase();

    /* a. 拿凭证 */
    const prep = await callApi(ident, '/alice/resource/prepare_upload', { tenant_id: '5', scene_id: '5', resource_type: 2 });
    if (!prep.json || prep.json.code !== 0 || !prep.json.data) {
      return { ok: false, reason: '参考图上传失败，请稍后重试' };
    }
    const svc = prep.json.data;
    const tok = svc.upload_auth_token;

    /* b. ApplyImageUpload */
    const applyQuery = 'Action=ApplyImageUpload&Version=2018-08-01&ServiceId=' + svc.service_id
      + '&NeedFallback=true&FileSize=' + buf.length + '&FileExtension=' + ext;
    const applyH = signV4('GET', 'www.doubao.com', '/top/v1', applyQuery, Buffer.alloc(0), tok, 'imagex', 'cn-north-1');
    const apply = await rawRequest({
      hostname: 'www.doubao.com', port: 443, path: '/top/v1?' + applyQuery, method: 'GET',
      headers: Object.assign({ 'Accept': 'application/json', 'User-Agent': DESKTOP_UA, 'Cookie': ident.cookie, 'Referer': DESKTOP_REFERER }, applyH)
    }, null, 30000);
    if (apply.status !== 200 || !apply.json || !apply.json.Result) {
      return { ok: false, reason: '参考图上传失败，请稍后重试' };
    }
    const ua = apply.json.Result.UploadAddress;
    const storeInfo = ua.StoreInfos[0];
    const upHost = ua.UploadHosts[0];
    const sessionKey = ua.SessionKey;

    /* c. 传二进制到 TOS
       ⚠️ 2026-11-18 抓包实测（之前一直 MismatchChecksum，错了四处）：
          ✗ PUT  <host>/<StoreUri>?uploadID=..&partNumber=1
          ✓ POST https://tos-d-x-hl.snssdk.com/upload/v1/<StoreUri>
          ✗ Content-CRC32: 4022420570   （十进制）
          ✓ Content-CRC32: 6436305d     （十六进制 8 位小写）
          ✓ 还要 X-Storage-U + Content-Disposition: attachment; filename="..." */
    const storageU = String(ident.storageU || ident.deviceId || '');
    const put = await rawRequest({
      hostname: upHost, port: 443,
      path: '/upload/v1/' + storeInfo.StoreUri,
      method: 'POST',
      headers: {
        'Authorization': storeInfo.Auth,
        'Content-CRC32': crc32hex(buf),
        'Content-Type': 'application/octet-stream',
        'Content-Length': buf.length,
        'Content-Disposition': 'attachment; filename="' + (path.basename(filePath) || 'undefined') + '"',
        'X-Storage-U': storageU,
        'User-Agent': DESKTOP_UA,
        'Referer': DESKTOP_REFERER
      }
    }, buf, 180000);
    if (put.status !== 200) {
      return { ok: false, reason: '参考图上传失败，请稍后重试' };
    }

    /* d. CommitImageUpload */
    const commitBody = Buffer.from(JSON.stringify({ SessionKey: sessionKey }));
    const commitQuery = 'Action=CommitImageUpload&Version=2018-08-01&ServiceId=' + svc.service_id;
    const commitH = signV4('POST', 'www.doubao.com', '/top/v1', commitQuery, commitBody, tok, 'imagex', 'cn-north-1');
    const commit = await rawRequest({
      hostname: 'www.doubao.com', port: 443, path: '/top/v1?' + commitQuery, method: 'POST',
      headers: Object.assign({
        'Accept': 'application/json', 'Content-Type': 'application/json',
        'Content-Length': commitBody.length,
        'User-Agent': DESKTOP_UA, 'Cookie': ident.cookie, 'Referer': DESKTOP_REFERER
      }, commitH)
    }, commitBody, 30000);
    if (commit.status !== 200) {
      return { ok: false, reason: '参考图上传失败，请稍后重试' };
    }

    /* 图片尺寸（给 tool/exec 的 width/height 用；读不到就按 1536x1024 兜底会被服务端忽略） */
    let w = 0, h = 0;
    try {
      const dim = imageSize(buf);
      w = dim.width; h = dim.height;
    } catch (e) { }

    return { ok: true, uri: storeInfo.StoreUri, width: w, height: h, size: buf.length, md5, fileName: path.basename(filePath) };
  } catch (e) {
    return { ok: false, reason: '参考图上传失败，请稍后重试' };
  }
}

/** CRC32（TOS 上传要 Content-CRC32，十进制字符串） */
let _crcTable = null;
function crc32(buf) {
  if (!_crcTable) {
    _crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      _crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) crc = _crcTable[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  return ((crc ^ 0xFFFFFFFF) >>> 0);
}

/** CRC32 十六进制（TOS 的 Content-CRC32 要 '6436305d' 这种，8 位小写） */
function crc32hex(buf) {
  return (crc32(buf) >>> 0).toString(16).padStart(8, '0');
}

/** 从图片二进制读宽高（PNG / JPEG），读不到返回 0 */
function imageSize(buf) {
  /* PNG */
  if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  /* JPEG：扫 SOF 段 */
  if (buf.length > 4 && buf[0] === 0xFF && buf[1] === 0xD8) {
    let i = 2;
    while (i < buf.length - 9) {
      if (buf[i] !== 0xFF) { i++; continue; }
      const mk = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if ((mk >= 0xC0 && mk <= 0xC3) || (mk >= 0xC5 && mk <= 0xC7) || (mk >= 0xC9 && mk <= 0xCB) || (mk >= 0xCD && mk <= 0xCF)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return { width: 0, height: 0 };
}

/* ═══════════════════ 主流程 ═══════════════════ */

function shortId() {
  return crypto.randomBytes(10).toString('base64url').slice(0, 22) + '-0202';
}
function uuid() { return crypto.randomUUID(); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

function fullItem(base) {
  const o = {
    id: base.id,
    type: base.type || 102,
    title: base.title || '视频',
    transform: base.transform,
    status: base.status === undefined ? 1 : base.status,
    version: base.version,
    created_by: base.created_by || 2,
    ext: {},
    asset: { asset_key: '', asset_short_url: '', type: 2, ext: {}, status: 0, video_info: {} }
  };
  if (base.created_at) o.created_at = base.created_at;
  if (base.updated_at) o.updated_at = base.updated_at;
  if (base.source_item_version !== undefined) o.source_item_version = base.source_item_version;
  if (base.frame_id !== undefined) o.frame_id = base.frame_id;
  return o;
}

/**
 * 执行一次完整生成
 * @param {object} o
 *   userDataDir   数据目录
 *   accountId     账号 id
 *   kind          'video' | 'image'
 *   prompt        提示词
 *   model         面板模型 key（如 'seedance-2-mini'）
 *   ratio         '16:9'
 *   duration      秒
 *   attachments   本地图片路径数组
 *   onProgress    (msg) => void
 *   pollInterval  轮询间隔（默认 8 秒）
 *   maxSeconds    最长等待（默认 900 秒）
 * @returns {{ok:boolean, videoUrl?:string, posterUrl?:string, width?:number, height?:number, duration?:number, reason?:string}}
 */
async function run(o) {
  const opt = o || {};
  const progress = typeof opt.onProgress === 'function' ? opt.onProgress : () => { };
  const userDataDir = String(opt.userDataDir || '');
  const accountId = String(opt.accountId || '');

  if (!userDataDir) return { ok: false, reason: '缺少数据目录' };
  if (!accountId) return { ok: false, reason: '缺少账号 id（新方法必须选账号）' };

  /* ① 身份 */
  const ident = readAccountIdentity(userDataDir, accountId);
  if (!ident.ok) return { ok: false, reason: ident.reason };
  _log('[纯协议] 身份就绪（' + ident.cookieCount + ' 条 cookie，web_id=' + (ident.webId || '无') + '）');

  const kind = String(opt.kind || 'video');
  const isVideo = kind !== 'image';
  const wire = wireModel(opt.model);
  const cap = isVideo ? modelDurationCap(wire) : 0;
  const duration = isVideo ? Math.min(cap, Math.max(4, Number(opt.duration) || 6)) : 0;
  const ratio = String(opt.ratio || '16:9');
  const prompt = String(opt.prompt || '');

  _log('[纯协议] 模型=' + wire + '  比例=' + ratio + (isVideo ? ('  时长=' + duration + ' 秒') : ''));

  /* ② 上传参考图 */
  const attachments = [];
  /* PREPARE_ATTACH（2026-11-27 抓包对齐）：pre_handle / resource/register 要用到
     md5 / size / file_name / identifier，所以把上传结果整份留下。 */
  const uploaded = [];
  const files = Array.isArray(opt.attachments) ? opt.attachments.filter(Boolean) : [];
  if (files.length) {
    progress('上传参考图 0/' + files.length);
    for (let i = 0; i < files.length; i++) {
      const up = await uploadImage(ident, files[i]);
      if (up.ok) {
        attachments.push({
          attachment_type: 1,
          image: { uri: up.uri, width: up.width || 1536, height: up.height || 1024 }
        });
        uploaded.push({
          uri: String(up.uri), md5: String(up.md5 || ''), size: Number(up.size) || 0,
          width: Number(up.width) || 1024, height: Number(up.height) || 1024,
          name: String(up.fileName || ('image' + (i + 1) + '.png')),
          identifier: (function () { try { return require('crypto').randomUUID(); } catch (e) { return String(Date.now()) + '-' + i; } })()
        });
        _log('[纯协议] 参考图 ' + (i + 1) + '/' + files.length + ' 已上传（' + Math.round(up.size / 1024) + 'KB）');
      } else {
        _log('[纯协议] 参考图 ' + (i + 1) + ' 上传失败：' + up.reason);
      }
      progress('上传参考图 ' + (i + 1) + '/' + files.length);
    }
  }

  /* ═══ PREPARE_ATTACH（2026-11-27 抓包对齐）═══
     桌面版带参考图提交时，tool/exec 之前会先做两件事（每张图各一次）：
       ① POST /alice/message/pre_handle_v2_without_conv
            → 返回 pre_generate_id，后续图片链式带上
       ② POST /alice/resource/register
            → 把 md5/size/宽高/file_name 注册到资源服务
     不做这两步，带图提交会被网关静默丢弃（200 空 body），画布在豆包那边也看不到。 */
  if (uploaded.length) {
    progress('预处理参考图');
    let preGenId = '';
    const localMessageId = (function () { try { return require('crypto').randomUUID(); } catch (e) { return String(Date.now()); } })();
    for (let i = 0; i < uploaded.length; i++) {
      const im = uploaded[i];
      try {
        const payload = {
          uplink_entity: {
            entity_type: 2,
            entity_content: {
              file: {
                file_name: im.name, key: im.uri, md5: im.md5, file_type: 2,
                image: { key: im.uri }, size: im.size
              },
              image: { key: im.uri }
            },
            identifier: im.identifier
          },
          bot_id: '7338286299411103781',
          local_message_id: localMessageId
        };
        if (preGenId) payload.pre_generate_id = preGenId;
        const rp = await callApi(ident, '/alice/message/pre_handle_v2_without_conv', payload, 30000);
        let jp = null; try { jp = JSON.parse(String(rp.raw || '')); } catch (e) { }
        if (jp && jp.code === 0 && jp.data && jp.data.pre_generate_id) preGenId = String(jp.data.pre_generate_id);
        _log('[纯协议] pre_handle ' + (i + 1) + '/' + uploaded.length + '：code=' + (jp ? jp.code : '?') + ' preGen=' + (preGenId || '(空)'));
      } catch (eP) { _log('[纯协议] pre_handle 失败：' + String((eP && eP.message) || eP).slice(0, 80)); }

      try {
        const rb = await callApi(ident, '/alice/resource/register', {
          tenant_id: '5', scene_id: '148',
          resource_list: [{
            uri: im.uri, resource_type: 2,
            meta: {
              image_meta: {
                data: { md5: im.md5, identifier: im.identifier },
                parse_extra: {},
                image_info: {
                  width: im.width, height: im.height, size: im.size,
                  md5: im.md5, file_name: im.name
                }
              }
            }
          }]
        }, 30000);
        let jr = null; try { jr = JSON.parse(String(rb.raw || '')); } catch (e) { }
        _log('[纯协议] resource/register ' + (i + 1) + '/' + uploaded.length + '：code=' + (jr ? jr.code : '?'));
      } catch (eR) { _log('[纯协议] resource/register 失败：' + String((eR && eR.message) || eR).slice(0, 80)); }
    }
  }

  /* ③ 建画布 */
  progress('建画布');
  const c1 = await callApi(ident, '/creativity/canvas_workspace/doc/create', {
    req: {
      conversation_id: '0', title: '新画布', initial_assets: [], create_new_conversation: true,
      conversation_init_ext: JSON.stringify({
        /* CLOUD_PC（2026-11-27 实测）：runtime_type=1 = 云电脑（对话不绑本机）；
           runtime_type=2 + local_app_id/local_device_id/device_name = 本地电脑
           （对话会绑到那台机器，网页里打开会提示「请前往 xxx 电脑继续对话」）。
           这里必须用 1。 */
        agent_task_param: JSON.stringify({ runtime_type: 1 }),
        mode_id: '3', model_item_key: '9', reasoning_effort: '4'
      })
    }
  });
  if (!c1.json || c1.json.code !== 0 || !c1.json.data || !c1.json.data.snapshot) {
    return { ok: false, reason: '准备失败，请稍后重试' };
  }
  const cws = String(c1.json.data.snapshot.canvas_workspace_id);
  const conv = String(c1.json.data.conversation_id || '');
  _log('[纯协议] 画布已建 ' + cws);

  try {
    /* ④ 取 idgen_session（2026-11-27 抓包对齐）
       页面流程是：doc/create → doc/get(need_idgen_session) → doc/actions。
       doc/get 返回的 idgen_session 是服务端给这次画布生成的 id 前缀，
       节点 id 必须是「<8位随机>-<idgen_session>-0202」；
       自己随便生成的 id（如 Xfgnf2pDAgYSeQ-0202）会让 tool/exec 被网关静默丢弃
       （响应 200 空 body，画布在豆包那边也看不到）。 */
    progress('取会话');
    let idgenSession = '';
    let docWsVer = '1';
    try {
      const g0 = await callApi(ident, '/creativity/canvas_workspace/doc/get', {
        req: { conversation_id: conv, canvas_workspace_id: cws, need_idgen_session: true }
      }, 30000);
      if (g0 && g0.json && g0.json.code === 0 && g0.json.data) {
        idgenSession = String(g0.json.data.idgen_session || '');
        const dv = g0.json.data.snapshot && g0.json.data.snapshot.doc && g0.json.data.snapshot.doc.version;
        if (dv !== undefined && dv !== null && String(dv)) docWsVer = String(dv);
      }
      _log('[纯协议] idgen_session=' + (idgenSession || '(空)') + '  docVersion=' + docWsVer);
    } catch (eIG) {
      _log('[纯协议] doc/get 取 idgen 失败: ' + String((eIG && eIG.message) || eIG).slice(0, 100));
    }

    /* 建节点 type=101 */
    progress('建节点');
    /* 有 idgen_session 就按页面格式拼；没有就退回旧的随机 id（并留日志，方便排查） */
    const _idPrefix = require('crypto').randomBytes(6).toString('base64url').slice(0, 8);
    const itemId = idgenSession ? (_idPrefix + '-' + idgenSession + '-0202') : shortId();
    if (!idgenSession) _log('[纯协议] 注意：没拿到 idgen_session，节点 id 用的是本地随机值');
    const a1 = await callApi(ident, '/creativity/canvas_workspace/doc/actions', {
      req: {
        canvas_workspace_id: cws, workspace_version: docWsVer,
        actions: [{
          type: 101, base_version: '0',
          target_item: {
            id: itemId, type: 102, title: isVideo ? '视频' : '图片', frame_id: '',
            transform: { x: 0, y: 0, width: 2048, height: 2048, rotation: 0, z_index: 0, flip_horizontal: false, flip_vertical: false },
            status: 1, version: 1, created_by: 2, ext: {},
            asset: { asset_key: '', asset_short_url: '', type: 2, ext: {}, status: 0, video_info: {} }
          }
        }]
      }
    });
    if (!a1.json || a1.json.code !== 0 || !a1.json.data || !a1.json.data.results) {
      return { ok: false, reason: '准备失败，请稍后重试' };
    }
    const i101 = a1.json.data.results[0].result_item;
    const ws2 = String(a1.json.data.workspace_version || '2');

    /* ⑤ 更新节点 type=103 */
    progress('更新节点');
    const upd = fullItem(i101);
    upd.transform = { x: -256, y: 304, width: 2560, height: 1440, rotation: 0, z_index: 0, flip_horizontal: false, flip_vertical: false };
    upd.version = (Number(i101.version) || 1) + 1;
    const a2 = await callApi(ident, '/creativity/canvas_workspace/doc/actions', {
      req: {
        canvas_workspace_id: cws, workspace_version: ws2,
        actions: [{ type: 103, base_version: String(i101.version), target_item: upd }]
      }
    });
    if (!a2.json || a2.json.code !== 0 || !a2.json.data || !a2.json.data.results) {
      return { ok: false, reason: '准备失败，请稍后重试' };
    }
    const i103 = fullItem(a2.json.data.results[0].result_item);
    const ws3 = String(a2.json.data.workspace_version || '3');

    /* ⑥ 提交生成 */
    progress('提交生成');
    const operation = isVideo
      ? {
        canvas_type: 50, generate_type: 1, prompt: prompt,
        attachments: attachments,
        use_model: wire,
        video_param: { duration: duration, ratio: ratio }
      }
      : {
        canvas_type: 10, generate_type: 1, prompt: prompt,
        attachments: attachments,
        use_model: wire,
        image_param: { ratio: ratio }
      };

    /* EXEC_RETRY（2026-11-27 实测）：豆包边缘层会**偶发**丢弃 tool/exec
       （同样参数、同样账号，两次挂第三次过）。原来一次失败就整条放弃 → 白等一轮。
       现在最多 3 次，每次换新的 a_bogus（callApi 内部随机生成）重发；
       业务错误（json.code != 0）不重试，只有「空 body / 连不上」才重试。 */
    /* DUAL_PROFILE：先 web 档案两次，再 desktop 档案两次；都丢才重建画布 */
    const _plan = [
      { profile: 'web', wait: 0 },
      { profile: 'web', wait: 2000 },
      { profile: 'desktop', wait: 3000 },
      { profile: 'desktop', wait: 6000 }
    ];
    let ex = null;
    for (let _try = 0; _try < _plan.length; _try += 1) {
      setQueryProfile(_plan[_try].profile);
      if (_plan[_try].wait) await new Promise(function (r) { setTimeout(r, _plan[_try].wait); });
      ex = await callApi(ident, '/creativity/canvas_workspace/tool/exec', {
      req: {
        canvas_workspace_id: cws,
        biding_item: i103,
        execute_request: {
          request_id: 'canvas-' + (isVideo ? 'video' : 'image') + ':' + i103.id + ':' + uuid(),
          operation: operation,
          canvas_context: {
            conversation_id: conv,
            trigger_scene: isVideo ? 'infinite_canvas_video_generator' : 'infinite_canvas_image_generator'
          }
        },
        callback_args: uuid(),
        workspace_version: ws3
      }
    }, 60000);

      /* EXEC_DUMP：每次尝试都留痕（状态码 / ct / agw / 长度），失败可回溯 */
      try {
        _log('[纯协议] tool/exec 第 ' + (_try + 1) + ' 次（' + currentQueryProfile() + '）：status=' + (ex && ex.status)
          + ' ct=' + String(((ex && ex.headers) || {})['content-type'] || '(无)').slice(0, 24)
          + ' agw=' + String(((ex && ex.headers) || {})['x-tt-agw-login'] || '(无)')
          + ' len=' + String((ex && ex.raw || '').length)
          + ' 节点=' + String(i103 && i103.id) + ' ws=' + String(ws3));
      } catch (eD1) { }

      const _empty = (!ex || !ex.raw || !ex.raw.length);
      const _netErr = (ex && ex.status !== 200);
      if (_empty || _netErr) {
        const _why = _netErr ? ('HTTP ' + (ex && ex.status)) : '空 body';
        const _next = _plan[_try + 1];
        if (_next) {
          _log('[纯协议] tool/exec 第 ' + (_try + 1) + ' 次被丢（' + _why + '）：' + currentQueryProfile()
            + ' 档案不行，下一次换「' + _next.profile + '」档案…');
          continue;
        }
        _log('[纯协议] tool/exec 连试 3 次都被丢（' + _why + '）');
      }
      break;
    }

    setQueryProfile('web');
    if (ex.status !== 200) {
      return { ok: false, reason: '提交失败，请稍后重试' };
    }
    if (ex.json && ex.json.code !== undefined && ex.json.code !== 0) {
      return { ok: false, quotaOut: !![], reason: '这个账号提交没通过，换一个账号再试' };
    }
    if (!ex.raw || !ex.raw.length) {
      /* 空 body：多半是参数/账号没权限，服务端静默拒绝。
         DESKTOP_ALIGN_1127 诊断：把这次请求的关键信息打出来，方便和抓包对比。 */
      /* DIAG_HDRS：把响应头里几条关键字段打出来，判断是「网关没认出登录态」还是别的原因 */
      try {
        const _h = ex.headers || {};
        const _pick = ['x-tt-agw-login', 'server-timing', 'x-tt-logid', 'content-type', 'x-tt-trace-id', 'x-ms-token'];
        const _kv = _pick.map(function (k) { return k + '=' + String(_h[k] === undefined ? '(无)' : _h[k]).slice(0, 40); }).join(' | ');
        _log('[纯协议] tool/exec 响应头：' + _kv);
      } catch (eH) { }
      _log('[纯协议] tool/exec 空 body：status=' + ex.status
        + ' rawLen=' + String((ex.raw || '').length)
        + ' json=' + (ex.json ? JSON.stringify(ex.json).slice(0, 120) : 'null')
        + ' 节点=' + String(i103 && i103.id)
        + ' wsVer=' + String(ws3)
        + ' 附件=' + String((attachments || []).length)
        + ' 模型=' + String(wire)
        + ' idgen=' + String(idgenSession || '(空)'));
      /* EXEC_FAILSTATE：失败后立刻读画布真实状态 —— 关键看两件事：
         ① 服务端当前的 workspace_version 和我们提交时用的 ws3 是否一致
         ② 那个节点在服务端是什么样（version / asset.status / 有没有 gen_task）
         不一致 = 我们的 ws 已经过期，tool/exec 必然被丢。 */
      let _failState = null;
      try {
        const gF = await callApi(ident, '/creativity/canvas_workspace/doc/get', {
          req: { canvas_workspace_id: cws }
        }, 30000);
        const d = (gF && gF.json && gF.json.data) || {};
        const snapDoc = (d.snapshot && d.snapshot.doc) || {};
        const items = snapDoc.items || {};
        const it = items[(i103 && i103.id) || ''] || null;
        _failState = {
          code: gF && gF.json && gF.json.code,
          serverWsVersion: snapDoc.version,
          itemCount: Object.keys(items).length,
          ourItem: it ? {
            version: it.version,
            assetStatus: (it.asset && it.asset.status),
            hasGenTask: !!(it.asset && it.asset.gen_task_info && it.asset.gen_task_info.message),
            type: it.type
          } : null,
          itemIds: Object.keys(items).slice(0, 6)
        };
        _log('[纯协议] 失败后画布状态：serverWs=' + String(snapDoc.version) + ' 我们提交用的 ws=' + String(ws3)
          + ' 节点数=' + String(Object.keys(items).length)
          + (it ? (' 该节点 version=' + String(it.version) + ' assetStatus=' + String(it.asset && it.asset.status)) : ' 节点不在画布里'));
      } catch (eFS) {
        _log('[纯协议] 失败后读画布状态出错：' + String((eFS && eFS.message) || eFS).slice(0, 80));
      }

      /* EXEC_DUMP：整条留档（含最近一次成功样本），用于和成功请求逐字对比 */
      try {
        const _dir = (function () {
          try {
            const d = require('path').join(userDataDir || require('os').tmpdir(), 'logs');
            fs.mkdirSync(d, { recursive: true });
            return d;
          } catch (e) { return require('os').tmpdir(); }
        })();
        const _file = _dir + '\\pure-exec-fail-' + Date.now() + '.json';
        fs.writeFileSync(_file, JSON.stringify({
          when: new Date().toISOString(),
          accountId: String(accountId || '').slice(0, 8),
          conversationId: conv,
          canvasWorkspaceId: cws,
          itemId: i103 && i103.id,
          workspaceVersion: ws3,
          idgenSession: idgenSession || '',
          docVersionUsed: String(docWsVer || ''),
          attachments: (attachments || []).length,
          model: wire,
          duration: duration,
          ratio: ratio,
          failReq: { url: ex.reqUrl || '', body: ex.reqBody || '', status: ex.status, headers: ex.headers || {}, raw: ex.raw || '' },
          failState: _failState || null,
          lastOk: _lastExecOk || null
        }, null, 2));
        _log('[纯协议] 失败现场已存：' + _file);
      } catch (eDump) { _log('[纯协议] 存失败现场失败：' + String((eDump && eDump.message) || eDump).slice(0, 80)); }
      /* REBUILD_CANVAS（2026-11-29 实测）：失败是跟着「这一条画布/节点」走的 ——
         同一条画布重发多少次都没用，但新建一条画布立刻能过（同账号同参数对照过）。
         所以这里不直接报失败，而是把整条流程（建画布→节点→提交）再来一次，只重来一轮。 */
      if (!opt._retryCanvas) {
        _log('[纯协议] 这条画布提交不上，新建一条画布重来一次…');
        return run(Object.assign({}, opt, { _retryCanvas: 1 }));
      }
      return { ok: false, reason: '提交没通过，换个提示词或换账号再试' };
    }
    _log('[纯协议] 已提交（响应 ' + ex.raw.length + ' 字节）');
    try {
      _lastExecOk = {
        when: new Date().toISOString(),
        url: ex.reqUrl || '', body: ex.reqBody || '',
        status: ex.status, headers: ex.headers || {}
      };
    } catch (eS) { }

    /* ⑦ 轮询 */
    const pollMs = Number(opt.pollInterval) || 8000;
    const maxSec = Number(opt.maxSeconds) || 900;
    const t0 = Date.now();
    let lastStatus = null;
    let posterUrl = '';

    progress('生成中…');
    while ((Date.now() - t0) / 1000 < maxSec) {
      await sleep(pollMs);
      const g = await callApi(ident, '/creativity/canvas_workspace/doc/get', { req: { canvas_workspace_id: cws } });
      if (!g.json || g.json.code !== 0) {
        _log('[纯协议] 轮询异常: ' + String(g.raw || g.err).slice(0, 120));
        continue;
      }
      const items = (g.json.data && g.json.data.snapshot && g.json.data.snapshot.doc && g.json.data.snapshot.doc.items) || {};
      const it = items[i103.id] || Object.values(items)[0];
      if (!it) continue;
      const a = it.asset || {};
      /* IMAGE_INFO_PARSE（2026-11-20，实测结构）：
         图片的结果**不在 video_info**（实测 video_info=null），而在 image_info：
           image_info.image_preview.url / image_info.image_thumb.url / image_info.key
         所以这里按任务类型取对应的对象。 */
      const vi = isVideo ? (a['video_info'] || {}) : (a['image_info'] || {});

      const waited = Math.round((Date.now() - t0) / 1000);
      if (a.status !== lastStatus) {
        _log('[纯协议] ' + waited + ' 秒：asset.status=' + a.status);
        lastStatus = a.status;
      }
      progress('生成中…（已等 ' + waited + ' 秒）');

      if (vi.poster_url) posterUrl = String(vi.poster_url);

      /* status=2 出片完成 */
      /* 图片结果结构备忘（2026-11-20 实测）：
           video_info = null；结果在 asset.image_info：
             image_info.image_preview.url / image_info.image_thumb.url
             image_info.key / image_uri（TOS key）
           asset.meta = {natural_width, natural_height}；asset.asset_short_url 是分享短链。 */
      if (a.status === 2) {
        /* PARSE_CALL_FIX：把 asset 也传进去 —— 图片的宽高在 asset.meta.natural_width，
           而 image_info.image_preview 有时不带 width/height。 */
        const parsed = parseVideoInfo(vi, isVideo, a);
        if (parsed.url) {
          return {
            ok: true,
            videoUrl: isVideo ? parsed.url : '',
            imageUrl: isVideo ? '' : parsed.url,
            posterUrl: posterUrl,
            width: parsed.width,
            height: parsed.height,
            duration: parsed.duration,
            assetKey: String(a.asset_key || '')
          };
        }
        /* status=2 但没解析出 url → 再等一轮（有时 video_info 滞后） */
        _log('[纯协议] status=2 但还没解析出地址，继续等…');
      }

      /* status=3 失败 —— 判断是额度 / 审核 / 普通失败
         QUOTA_OR_FAIL（2026-11-18，用户要求）：额度没了必须标出来。
         豆包不给额度字段，只能从 gen_task_info 的 message/code 找线索：
           · 命中额度关键词 → quotaOut=true（上层给账号打「额度已用完」）
           · 命中审核关键词 / code=2 → 审核失败
           · code=3 且无文案 → 豆包在额度耗尽时也回「生成失败，请重试」，
             按用户规则算「这个号暂时不能用」→ quotaOut=true */
      if (a.status === 3) {
        const gti = a['gen_task_info'] || {};
        const _txt = [
          String(gti['message'] || ''),
          String(gti['msg'] || ''),
          String(a['message'] || ''),
          String(a['fail_reason'] || '')
        ].join(' | ');
        const _code = Number(gti['code']);

        if (/额度|quota|升级至标准套餐|升级套餐|免费次数|次数已用完|今日已用完|上限/i.test(_txt)) {
          return { ok: false, quotaOut: !![], reason: '这个账号今天的额度用完了，换一个账号或明天再试' };
        }
        if (/审核|违规|版权|敏感|风险|不合规/i.test(_txt) || _code === 2) {
          return { ok: false, reason: '内容没过审核，换个说法或换张参考图再试' };
        }
        if (_code === 3) {
          return { ok: false, quotaOut: !![], reason: '这个账号暂时不能生成，换一个账号再试' };
        }
        return { ok: false, reason: '生成失败，请重试' };
      }
    }

    return { ok: false, reason: '等待超时（' + maxSec + ' 秒）' };
  } finally {
    /* 不主动删画布：用户可能还要在豆包里看 */
  }
}

/**
 * 豆包返回的视频地址是 **base64 编码**过的（实测：aHR0cHM6Ly92MjYtdmRs... = https://v26-vdl.doubao.com/...）
 * 这里判断一下：能解出 http(s) 就解，否则原样返回。
 */
function decodeMaybeBase64(v) {
  const s0 = String(v || '');
  if (!s0) return '';
  if (s0.indexOf('http://') === 0 || s0.indexOf('https://') === 0) return s0;
  try {
    const dec = Buffer.from(s0, 'base64').toString('utf8');
    if (dec.indexOf('http://') === 0 || dec.indexOf('https://') === 0) return dec;
  } catch (e) { }
  return s0;
}

/**
 * 从 video_info 里解析出可下载地址
 * video_info 结构（实测）：
 *   { poster_url, video_model: "{\"video_id\":\"v0269cg...\",\"video_duration\":6.08,...}", ... }
 */
function parseVideoInfo(vi, isVideo, asset) {
  const out = { url: '', width: 0, height: 0, duration: 0 };
  try {
    let vm = {};
    if (typeof vi['video_model'] === 'string') {
      try { vm = JSON.parse(vi['video_model']); } catch (e) { }
    } else if (vi['video_model'] && typeof vi['video_model'] === 'object') {
      vm = vi['video_model'];
    }

    /* 优先 video_list → 取最高码率 */
    const list = vm['video_list'] || vi['video_list'] || null;
    if (list && typeof list === 'object') {
      const keys = Object.keys(list);
      /* 常见键：video_1 / video_2 / main_url … */
      let best = null;
      keys.forEach(k => {
        const v = list[k];
        if (v && v['main_url']) {
          if (!best || (v['bit_rate'] || 0) > (best['bit_rate'] || 0)) best = v;
        }
      });
      if (best) {
        out.url = decodeMaybeBase64(String(best['main_url']));
        out.width = Number(best['width']) || 0;
        out.height = Number(best['height']) || 0;
      }
    }

    /* 退回 video_id 组 play url */
    if (!out.url && vm['video_id']) {
      out.url = 'https://www.doubao.com/video/' + String(vm['video_id']);
    }

    out.duration = Number(vm['video_duration']) || 0;

    /* IMAGE_INFO_PARSE：实测 image_info 的真实结构（2026-11-20）：
         { key, image_uri, image_thumb:{url,...}, image_preview:{url,...}, url_formats:{webp} }
       优先级：image_preview（大图）→ image_thumb → main_url → key 拼 TOS 域名。 */
    if (!isVideo) {
      const _pick = [
        vi['image_preview'] && vi['image_preview']['url'],
        vi['image_thumb'] && vi['image_thumb']['url'],
        vi['main_url'],
        vi['url']
      ].map(function (x) { return String(x || ""); }).filter(function (x) { return /^https?:\/\//.test(x); });
      if (_pick.length) out.url = _pick[0];
      /* 宽高：image_preview 里有，取不到再用 asset.meta */
      const _pv = vi['image_preview'] || {}, _th = vi['image_thumb'] || {};
      out.width = Number(_pv['width'] || _th['width'] || 0) || out.width;
      out.height = Number(_pv['height'] || _th['height'] || 0) || out.height;
    }
    if (vi['natural_width']) out.width = Number(vi['natural_width']) || out.width;
    if (vi['natural_height']) out.height = Number(vi['natural_height']) || out.height;

    /* 宽高在 asset.meta 里（实测：{"natural_width":1280,"natural_height":720,"duration":6.05}） */
    const meta = vi['_meta'] || (asset && asset['meta']) || {};
    if (!out.width && meta['natural_width']) out.width = Number(meta['natural_width']) || 0;
    if (!out.height && meta['natural_height']) out.height = Number(meta['natural_height']) || 0;
    if (!out.duration && meta['duration']) out.duration = Number(meta['duration']) || 0;
  } catch (e) { }
  return out;
}

module.exports = {
  run,
  setQueryProfile,
  currentQueryProfile,
  uploadImage,
  readAccountIdentity,
  wireModel,
  modelDurationCap,
  setLogger,
  decodeMaybeBase64,
  crc32,
  crc32hex,
  MODEL_WIRE_MAP
};
