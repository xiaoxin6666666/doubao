'use strict';
/* ═══════════════════════════════════════════════════════════════════════
   canvas-4k.js —— 豆包画布「4K 超清」纯协议
     上传视频进画布 / 建画布节点 / 发起 4K 后处理 / 轮询结果 / 取地址
     全部按 2026-12-12 真机抓包实现（capture-4k-*.jsonl）

     不修改 canvas-pure-protocol.js，只借它的 readAccountIdentity 读登录态
   ═══════════════════════════════════════════════════════════════════════ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');

const PURE = require('./canvas-pure-protocol');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36';
let _log = () => { };
let USER_DIR_HINT = '';
let ACCOUNT_HINT = '';
function setLogger(fn) { if (typeof fn === 'function') _log = fn; }

/* ─────────── 身份 + 请求基础 ─────────── */

function identity(userDataDir, accountId) {
  const id = PURE.readAccountIdentity(String(userDataDir || ''), String(accountId || ''));
  if (!id || !id.ok) return { ok: false, reason: (id && id.reason) || '读不到登录态' };
  return id;
}

/* STORAGE_U_HEADER：TOS 上传必须带 X-Storage-U=<用户 id>，
   否则片子传上去了也不属于这个账号（页面上「无法播放」）。
   id 在 ck 存档的 storage.__tea_cache_tokens_2562.user_unique_id。 */
function readUserId(userDataDir, accountId) {
  try {
    const dir = path.join(String(userDataDir || ''), 'ck-archive');
    if (!fs.existsSync(dir)) return '';
    const f = fs.readdirSync(dir).filter(x => /^doubao-/.test(x) && x.indexOf(String(accountId)) >= 0)[0];
    if (!f) return '';
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const st = j.storage || {};
    try {
      const raw = st['__tea_cache_tokens_2562'];
      if (raw) {
        const o = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (o && o.user_unique_id) return String(o.user_unique_id);
      }
    } catch (e) { }
    if (st['flow_tea_user_id']) return String(st['flow_tea_user_id']);
    return '';
  } catch (e) { return ''; }
}

function rnd(n) {
  const cs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const b = crypto.randomBytes(n);
  let out = '';
  for (let i = 0; i < n; i += 1) out += cs[b[i] % cs.length];
  return out;
}

function buildQuery(ident) {
  return [
    'version_code=20800', 'language=zh', 'device_platform=web',
    'doubao_device_platform=web', 'os=windows',
    'aid=497858', 'real_aid=497858', 'pkg_type=release_version',
    'device_id=' + (ident.deviceId || ''), 'pc_version=3.49.10', 'doubao_pc_version=3.49.10',
    'web_id=' + (ident.webId || ''), 'tea_uuid=' + (ident.webId || ident.deviceId || ''),
    'region=CN', 'sys_region=CN', 'samantha_web=1', 'web_platform=browser',
    'use-olympus-account=1',
    'a_bogus=' + rnd(188),
    'web_tab_id=' + crypto.randomUUID()
  ].join('&');
}

function baseHeaders(ident) {
  return {
    'Accept': 'application/json, text/plain, */*',
    'Agw-Js-Conv': 'str',
    'Cookie': ident.cookie,
    'User-Agent': UA,
    'Origin': 'https://www.doubao.com',
    'Referer': 'https://www.doubao.com/chat/',
    'sec-ch-ua': '"Chromium";v="147", "Not.A/Brand";v="8"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"'
  };
}

function httpsJson(opts, bodyBuf, timeoutMs) {
  return new Promise(resolve => {
    let done = false;
    const fin = v => { if (!done) { done = true; resolve(v); } };
    const r = https.request(opts, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) { }
        fin({ status: res.statusCode, raw: d, json: j, headers: res.headers || {} });
      });
    });
    r.on('error', e => fin({ status: 0, raw: '', err: String((e && e.message) || e) }));
    r.setTimeout(timeoutMs || 60000, () => { try { r.destroy(); } catch (e) { } fin({ status: 0, raw: '', err: 'timeout' }); });
    if (bodyBuf) r.write(bodyBuf);
    r.end();
  });
}

/* 调豆包业务接口（POST/GET 都行） */
async function api(ident, pathname, bodyObj, opt) {
  const o = opt || {};
  const method = o.method || 'POST';
  const qs = o.query || buildQuery(ident);
  const body = method === 'GET' ? '' : JSON.stringify(bodyObj || {});
  const headers = Object.assign(baseHeaders(ident), {
    'Content-Type': 'application/json'
  });
  if (method !== 'GET') headers['Content-Length'] = Buffer.byteLength(body);
  const r = await httpsJson({
    hostname: 'www.doubao.com', port: 443,
    path: pathname + '?' + qs,
    method: method,
    headers: headers
  }, body || null, o.timeoutMs || 60000);
  r.reqUrl = pathname;
  r.reqBody = body;
  return r;
}

/* ─────────── 画布读 ─────────── */

async function docGet(ident, canvasId, opt) {
  const o = opt || {};
  /* CANVAS4K_BODYFIX：真机抓包的形状是 {req:{conversation_id,canvas_workspace_id,item_ids,need_idgen_session}} */
  const r = await api(ident, '/creativity/canvas_workspace/doc/get', {
    req: {
      conversation_id: String(o.conversationId || ''),
      canvas_workspace_id: canvasId,
      item_ids: Array.isArray(o.itemIds) ? o.itemIds : [],
      need_idgen_session: !!o.needIdgen
    }
  });
  if (!r.json || r.json.code !== 0) {
    return { ok: false, reason: 'doc/get 失败 ' + r.status + ' ' + String(r.raw || '').slice(0, 160) };
  }
  const snap = (r.json.data && r.json.data.snapshot) || {};
  /* IDGEN_AND_CREATE_FIX：节点 id 必须是 <8位>-<idgen_session>-0202，
     所以顺手把 idgen_session 带回来 */
  return {
    ok: true,
    version: String(snap.version || (snap.doc && snap.doc.version) || ''),
    items: (snap.doc && snap.doc.items) || {},
    idgenSession: String((r.json.data && r.json.data.idgen_session) || ''),
    raw: r.json
  };
}

async function abilityDetail(ident) {
  const r = await api(ident, '/creativity/canvas/fetch_video_ability_detail', { ability_type: 51 });
  const tabs = (r.json && r.json.data && r.json.data.tab_list) || [];
  return { ok: !!(tabs.length), tabs: tabs.map(t => t.key), raw: r.json };
}

function findItemByVid(items, vid) {
  const k = String(vid || '');
  if (!k) return null;
  for (const id of Object.keys(items || {})) {
    const it = items[id];
    const a = it && it.asset;
    if (a && String(a.asset_key || '') === k) return { id, item: it };
    if (a && a.video_info && String(a.video_info.vid || '') === k) return { id, item: it };
  }
  return null;
}

/* ─────────── 上传视频（prepare_upload → Apply → TOS → Commit） ─────────── */

function hmac(k, d) { return crypto.createHmac('sha256', k).update(d).digest(); }
function sha256hex(d) { return crypto.createHash('sha256').update(d).digest('hex'); }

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
  const canonHeaders = Object.keys(h).sort().map(k => k + ':' + h[k] + '\n').join('');
  const signedHeaders = Object.keys(h).sort().join(';');
  const canonReq = [method, pathname, canonQuery, canonHeaders, signedHeaders, payloadHash].join('\n');
  const scope = dateStamp + '/' + region + '/' + service + '/aws4_request';
  const strToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonReq)].join('\n');
  let k = hmac('AWS4' + tok.secret_key, dateStamp);
  k = hmac(k, region); k = hmac(k, service); k = hmac(k, 'aws4_request');
  const sig = crypto.createHmac('sha256', k).update(strToSign).digest('hex');
  h['authorization'] = 'AWS4-HMAC-SHA256 Credential=' + tok.access_key + '/' + scope +
    ', SignedHeaders=' + signedHeaders + ', Signature=' + sig;
  return { headers: h, amzDate: amzDate };
}

/* VOD_SIGN_V2：真机 ApplyUploadInner 的 SignedHeaders 只有
   x-amz-date;x-amz-security-token（POST 再加 x-amz-content-sha256），**不含 host**。
   之前按标准 SigV4 把 host 也签进去 → 服务端 200 但 Result 为空。 */
function signVod(method, pathname, queryStr, bodyBuf, tok, opts) {
  const o = opts || {};
  const now = new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.[0-9]{3}/, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256hex(bodyBuf || '');
  const service = 'vod', region = 'cn-north-1';

  const qPairs = String(queryStr || '').split('&').filter(Boolean).map(x => {
    const i = x.indexOf('=');
    return [x.slice(0, i), x.slice(i + 1)];
  }).sort((a, b) => (a[0] < b[0] ? -1 : (a[0] > b[0] ? 1 : 0)));
  const canonQuery = qPairs.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');

  const signedList = ['x-amz-date', 'x-amz-security-token'];
  if (o.withSha256) signedList.push('x-amz-content-sha256');
  signedList.sort();

  const vals = {
    'x-amz-date': amzDate,
    'x-amz-security-token': tok.session_token,
    'x-amz-content-sha256': payloadHash
  };
  const canonHeaders = signedList.map(k => k + ':' + vals[k] + '\n').join('');
  const signedHeaders = signedList.join(';');
  const canonReq = [method, pathname, canonQuery, canonHeaders, signedHeaders, payloadHash].join('\n');
  const scope = dateStamp + '/' + region + '/' + service + '/aws4_request';
  const strToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256hex(canonReq)].join('\n');
  let k = hmac('AWS4' + tok.secret_key, dateStamp);
  k = hmac(k, region); k = hmac(k, service); k = hmac(k, 'aws4_request');
  const sig = crypto.createHmac('sha256', k).update(strToSign).digest('hex');

  return {
    amzDate: amzDate,
    headers: {
      'x-amz-date': amzDate,
      'x-amz-security-token': tok.session_token,
      'x-amz-content-sha256': payloadHash,
      'Authorization': 'AWS4-HMAC-SHA256 Credential=' + tok.access_key + '/' + scope +
        ', SignedHeaders=' + signedHeaders + ', Signature=' + sig
    }
  };
}

async function uploadVideo(ident, filePath, onProgress, ctx) {
  if (ctx) {
    USER_DIR_HINT = String(ctx.userDataDir || '');
    ACCOUNT_HINT = String(ctx.accountId || '');
  }
  const opt_title = ctx ? String(ctx.title || '') : '';
  const opt_canvasId = ctx ? String(ctx.canvasId || '') : '';
  const prog = typeof onProgress === 'function' ? onProgress : () => { };
  if (!fs.existsSync(filePath)) return { ok: false, reason: '文件不存在' };
  const buf = fs.readFileSync(filePath);
  const size = buf.length;
  _log('[4K] 上传 ' + path.basename(filePath) + '  ' + (Math.round(size / 1024 / 10) / 100) + 'MB');

  /* ① prepare_upload → STS */
  prog('准备上传');
  const prep = await api(ident, '/alice/resource/prepare_upload', { tenant_id: '4', scene_id: '133', resource_type: 4 });
  const d0 = prep.json && prep.json.data;
  if (!d0 || !d0.upload_auth_token) {
    return { ok: false, reason: 'prepare_upload 失败 ' + prep.status + ' ' + String(prep.raw || '').slice(0, 140) };
  }
  const tok = d0.upload_auth_token;
  const space = d0.service_id || 'doubao_user_video';

  /* ② ApplyUploadInner（要 SigV4） */
  prog('申请上传地址');
  const applyPath = '/';
  const applyQuery = 'Action=ApplyUploadInner&Version=2020-11-19&SpaceName=' + space +
    '&FileType=video&IsInner=1&NeedFallback=true&FileSize=' + size +
    '&s=' + rnd(10);
  const s1 = signVod('GET', '/top/v1', applyQuery, '', tok);
  const apply = await httpsJson({
    hostname: 'www.doubao.com', port: 443,
    path: '/top/v1?' + applyQuery,
    method: 'GET',
    headers: Object.assign(baseHeaders(ident), s1.headers)
  }, null, 60000);
  const res1 = apply.json && apply.json.Result;
  const node = res1 && res1.InnerUploadAddress && res1.InnerUploadAddress.UploadNodes && res1.InnerUploadAddress.UploadNodes[0];
  if (!node) return { ok: false, reason: 'ApplyUploadInner 没返回上传节点 ' + apply.status + ' ' + String(apply.raw || '').slice(0, 400) };

  const vid = String(node.Vid || '');
  const store = (node.StoreInfos && node.StoreInfos[0]) || {};
  const storeUri = String(store.StoreUri || '');
  const storeAuth = String(store.Auth || '');
  if (!vid || !storeUri) return { ok: false, reason: '上传节点缺 Vid/StoreUri' };

  /* ③ TOS 二进制上传 */
  prog('上传中 ' + Math.round(size / 1024) + 'KB');
  const uploadHost = store.UploadHost || 'tos-d-x-lf.douyin.com';
  const upr = await new Promise(resolve => {
    const req = https.request({
      hostname: uploadHost, port: 443,
      path: '/upload/v1/' + storeUri,
      method: 'POST',
      headers: (function () {
        /* TOS_CRC32：TOS 会校验 CRC32，不带就回 Mismatch CRC32 */
        const h = {
          'Content-Type': 'application/octet-stream',
          'Content-Length': size,
          'Authorization': storeAuth,
          'User-Agent': UA
        };
        try { h['Content-CRC32'] = (PURE.crc32(buf) >>> 0).toString(16); } catch (e) { }
        /* TOS_HDR_ALIGN：页面发的是 Content-Disposition，没有 Content-MD5 */
        h['Content-Disposition'] = 'attachment; filename="' + String(require('node:path')['basename'](filePath) || 'video.mp4') + '"';
        h['Referer'] = 'https://www.doubao.com/';
        try { const uid = readUserId(USER_DIR_HINT, ACCOUNT_HINT); if (uid) h['X-Storage-U'] = uid; } catch (e) { }
        return h;
      })()
    }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => resolve({ status: res.statusCode, raw: d }));
    });
    req.on('error', e => resolve({ status: 0, raw: String(e.message || e) }));
    req.setTimeout(180000, () => { try { req.destroy(); } catch (e) { } resolve({ status: 0, raw: 'timeout' }); });
    req.write(buf);
    req.end();
  });
  let upJson = null;
  try { upJson = JSON.parse(upr.raw); } catch (e) { }
  if (!upJson || Number(upJson.code) !== 2000) {
    return { ok: false, reason: 'TOS 上传失败 ' + upr.status + ' ' + String(upr.raw || '').slice(0, 140), vid };
  }

  /* ④ CommitUploadInner */
  prog('提交上传');
  /* COMMIT_META_FULL：抓包里 metaConfig 是这一整套，少了 ff_metadata / need_md5
     上传回来的视频在页面上会「无法播放」 */
  /* COMMIT_ONLY_SESSIONKEY：抓包 body 只有 SessionKey；fileType/mediaConfig 都在
     SessionKey 那个 base64 里，外面再塞字段反而可能让它跳过转码 */
  const commitBody = JSON.stringify({
    SessionKey: String(node.SessionKey || '')
  });

  const commitQuery = 'Action=CommitUploadInner&Version=2020-11-19&SpaceName=' + space;
  const s2 = signVod('POST', '/top/v1', commitQuery, commitBody, tok, { withSha256: true });
  const commit = await httpsJson({
    hostname: 'www.doubao.com', port: 443,
    path: '/top/v1?' + commitQuery,
    method: 'POST',
    headers: Object.assign(baseHeaders(ident), s2.headers, {
      'Content-Type': 'text/plain;charset=UTF-8',
      'Content-Length': Buffer.byteLength(commitBody)
    })
  }, commitBody, 90000);
  const rs = commit.json && commit.json.Result && commit.json.Result.Results && commit.json.Result.Results[0];
  const meta = (rs && rs.VideoMeta) || {};
  _log('[4K] 上传完成 vid=' + vid + '  ' + (meta.Width || '?') + 'x' + (meta.Height || '?'));

  /* REGISTER_AND_REVIEW：页面在 Commit 之后还会做两步，缺了素材不可播 / 4K 会 11904
       ⑤ doc/review（内容审核，文本=节点标题）
       ⑥ alice/resource/register（素材登记，返回 resource_id） */
  try {
    const title = String(opt_title || (filePath ? path.basename(filePath) : '视频'));
    await api(ident, '/creativity/canvas_workspace/doc/review', {
      req: { contents: [{ content_type: 2, text: title }] }
    });
    _log('[4K] 内容审核已提交');
  } catch (eRv) { _log('[4K] 审核失败（继续）：' + String((eRv && eRv.message) || eRv)); }

  let resourceId = '';
  try {
    const identifier = 'toolbar:' + String(opt_canvasId || '') + ':1:add:' + crypto.randomUUID() + ':2:video:0';
    const rg = await api(ident, '/alice/resource/register', {
      tenant_id: '5',
      scene_id: '148',
      resource_list: [{
        uri: 'vod://' + space + '/' + vid,
        resource_type: 4,
        meta: {
          video_meta: {
            vid: vid,
            custom_video_meta: {
              file_name: String(path.basename(filePath || 'video.mp4')),
              identifier: identifier,
              duration_ms: Math.round((Number(meta.Duration) || 0) * 1000),
              size_byte: Number(meta.Size) || size,
              format: String(meta.Format || 'MP4'),
              codec: String(meta.Codec || 'h264'),
              height: Number(meta.Height) || 0,
              width: Number(meta.Width) || 0
            }
          }
        }
      }]
    });
    const key = 'vod://' + space + '/' + vid;
    resourceId = String((rg.json && rg.json.data && rg.json.data[key] && rg.json.data[key].resource_id) || '');
    _log('[4K] 素材登记 ' + (resourceId ? ('OK resource_id=' + resourceId) : ('失败 ' + String(rg.raw || '').slice(0, 160))));
  } catch (eRg) { _log('[4K] 素材登记异常：' + String((eRg && eRg.message) || eRg)); }

  /* PLAYINFO_CHECK：确认这个 vid 在服务端能播（拿不到播放信息 = 页面会显示无法播放） */
  try {
    const pq = 'Action=GetPlayInfo&Version=2020-11-19&Vid=' + encodeURIComponent(vid) + '&s=' + rnd(10);
    const sp = signVod('GET', '/top/v1', pq, '', tok);
    const pr = await httpsJson({
      hostname: 'www.doubao.com', port: 443,
      path: '/top/v1?' + pq, method: 'GET',
      headers: Object.assign(baseHeaders(ident), sp.headers)
    }, null, 30000);
    const pi = pr.json && pr.json.Result;
    const hasUrl = !!(pi && (pi.PlayInfoList && pi.PlayInfoList.length || pi.PosterUrl));
    _log('[4K] 播放信息 ' + (hasUrl ? 'OK' : '查不到（STS 无该权限，忽略）'));
  } catch (ePi) { _log('[4K] 播放信息查询失败：' + String((ePi && ePi.message) || ePi)); }

  return {
    ok: true, vid: vid, storeUri: storeUri,
    width: Number(meta.Width) || 0, height: Number(meta.Height) || 0,
    duration: Number(meta.Duration) || 0, mime: 'video/mp4', codec: String(meta.Codec || ''),
    size: Number(meta.Size) || size
  };
}

/* ─────────── 从账号窗口取现成画布 ───────────
   RESOLVE_CANVAS_FROM_WINDOW：API 新建的画布不能提交任务（11904 no snapshot），
   只能用页面里已经存在的画布。账号窗口是本地 CDP，扫一下端口读 location.href 就行。 */

function httpJson(port, p) {
  return new Promise(res => {
    let req;
    try {
      req = require('node:http').get({ host: '127.0.0.1', port, path: p, timeout: 1200 }, r => {
        let d = '';
        r.on('data', c => d += c);
        r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { res(null); } });
      });
    } catch (e) { return res(null); }
    req.on('error', () => res(null));
    req.on('timeout', () => { try { req.destroy(); } catch (e) { } res(null); });
  });
}

async function findAccountWindowPage() {
  let WebSocket = null;
  try { WebSocket = require('ws'); } catch (e) { return null; }
  for (let port = 9400; port <= 9900; port += 1) {
    const list = await httpJson(port, '/json/list');
    if (!Array.isArray(list)) continue;
    const t = list.find(x => (x.type === 'page' || x.type === 'webview') && /doubao\.com/.test(String(x.url || '')));
    if (!t) continue;
    try {
      const ws = new WebSocket(t.webSocketDebuggerUrl, { handshakeTimeout: 4000 });
      const href = await new Promise(resolve => {
        const tm = setTimeout(() => { try { ws.close(); } catch (e) { } resolve(''); }, 6000);
        ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'location.href', returnByValue: true } })));
        ws.on('message', m => {
          const o = JSON.parse(m);
          if (o.id === 1) { clearTimeout(tm); try { ws.close(); } catch (e) { } resolve(o.result && o.result.result ? String(o.result.result.value || '') : ''); }
        });
        ws.on('error', () => { clearTimeout(tm); resolve(''); });
      });
      if (href) return { port, href, wsUrl: t.webSocketDebuggerUrl };
    } catch (e) { }
  }
  return null;
}

/* CANVAS_VIA_PAGE：跟用户手动一样——在账号窗口点「创建新画布」，
   再用新会话 id 反查画布。API 建的画布提交 4K 会 11904，页面建的不会。 */
async function cdpConn(port, wsUrl) {
  let WS = null;
  try { WS = require('ws'); } catch (e) { return null; }
  const ws = new WS(wsUrl, { handshakeTimeout: 5000 });
  let id = 0;
  const pend = new Map();
  ws.on('message', m => {
    let o; try { o = JSON.parse(m); } catch (e) { return; }
    const p = pend.get(o.id); if (!p) return; pend.delete(o.id);
    o.error ? p.reject(new Error(JSON.stringify(o.error))) : p.resolve(o.result);
  });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  return {
    ws,
    eval: (expr) => new Promise((res, rej) => {
      const my = ++id; pend.set(my, { resolve: res, reject: rej });
      ws.send(JSON.stringify({ id: my, method: 'Runtime.evaluate', params: { expression: expr, returnByValue: true, awaitPromise: true } }));
      setTimeout(() => { if (pend.has(my)) { pend.delete(my); rej(new Error('timeout')); } }, 15000);
    })
  };
}

async function createCanvasViaPage(prog) {
  const pg = await findAccountWindowPage();
  if (!pg || !pg.port || !pg.wsUrl) return { ok: false, reason: '账号窗口没开（先在软件里打开豆包账号窗口）' };
  let c = null;
  try { c = await cdpConn(pg.port, pg.wsUrl); } catch (e) { return { ok: false, reason: '连不上账号窗口 CDP' }; }
  if (!c) return { ok: false, reason: '缺 ws 模块' };
  const CLICK = "(function(){ var all=document.querySelectorAll('button,div[role=button],a,span'); var want=['创建新画布','新建画布']; for (var w=0;w<want.length;w++){ for (var i=0;i<all.length;i++){ var t=(all[i].textContent||'').trim(); if (t===want[w]){ var r=all[i].getBoundingClientRect(); if (r.width>2 && r.height>2){ all[i].click(); return want[w]; } } } } return ''; })()";
  try {
    if (prog) prog('新建画布');
    const clicked = await c.eval(CLICK).catch(() => null);
    const btn = clicked && clicked.result ? String(clicked.result.value || '') : '';
    if (!btn) return { ok: false, reason: '账号窗口里没找到「创建新画布」按钮（先进画布页）' };
    _log('[4K] 已点「' + btn + '」');
    let conv = '';
    for (let i = 0; i < 12; i += 1) {
      await new Promise(r => setTimeout(r, 800));
      const href = await c.eval('location.href').catch(() => null);
      const h = href && href.result ? String(href.result.value || '') : '';
      const m = /\/chat\/(\d+)/.exec(h);
      if (m && m[1] && m[1] !== '0') { conv = m[1]; break; }
    }
    return { ok: !!conv, conversationId: conv, reason: conv ? '' : '新建后拿不到会话 id' };
  } finally {
    try { c.ws.close(); } catch (e) { }
  }
}

/* 从会话 id 反查画布 id */
async function canvasByConversation(ident, convId) {
  const r = await api(ident, '/creativity/canvas_workspace/doc/get', {
    req: { conversation_id: String(convId), canvas_workspace_id: '', need_idgen_session: true }
  });
  const snap = r.json && r.json.data && r.json.data.snapshot;
  if (!snap) return { ok: false, reason: '这个会话里没有画布（' + r.status + '）' };
  return {
    ok: true,
    canvasId: String(snap.canvas_workspace_id || ''),
    conversationId: String(convId),
    version: String(snap.version || '1'),
    idgenSession: String((r.json.data && r.json.data.idgen_session) || '')
  };
}

/* ─────────── 建画布（每账号一个 4K 专用画布） ─────────── */

async function createCanvas(ident, title) {
  const r = await api(ident, '/creativity/canvas_workspace/doc/create', {
    req: {
      conversation_id: '0',
      title: String(title || '4K 超清'),
      initial_assets: [],
      create_new_conversation: true,
      conversation_init_ext: JSON.stringify({
        agent_task_param: JSON.stringify({ runtime_type: 1 }),
        mode_id: '3', model_item_key: '9', reasoning_effort: '4'
      })
    }
  });
  const d = r.json && r.json.data;
  const snap = d && d.snapshot;
  if (!r.json || r.json.code !== 0 || !snap) {
    return { ok: false, reason: '建画布失败 ' + r.status + ' ' + String(r.raw || '').slice(0, 160) };
  }
  return {
    ok: true,
    canvasId: String(snap.canvas_workspace_id || ''),
    conversationId: String(d.conversation_id || ''),
    version: String(snap.version || '1')
  };
}

/* ─────────── 建画布节点 ─────────── */

function itemId(idgen, kind) {
  /* IDGEN_AND_CREATE_FIX：真机形状 <d+7位>-<idgen_session>-0201/0202
     （自己乱编会让 tool/exec 被网关静默丢弃） */
  const head = 'd' + rnd(7);
  const mid = String(idgen || '');
  const tail = kind === 'upload' ? '0201' : '0202';
  if (!mid) return head + '-' + rnd(12) + '-' + tail;
  return head + '-' + mid + '-' + tail;
}

async function addCanvasItem(ident, o) {
  const opt = o || {};
  const canvasId = String(opt.canvasId || '');
  const vid = String(opt.vid || '');
  if (!canvasId || !vid) return { ok: false, reason: '缺 canvasId 或 vid' };

  const id = opt.id || itemId(String(opt.idgenSession || ''), 'upload');
  const w = Number(opt.width) || 720;
  const h = Number(opt.height) || 1280;
  const W = 2048;
  const H = Math.round(W * h / w);

  const payload = {
    req: {
      canvas_workspace_id: canvasId,
      workspace_version: String(opt.workspaceVersion || '1'),
      actions: [{
        type: 101,
        base_version: '0',
        target_item: {
          id: id, type: 2,
          title: String(opt.title || ('视频-' + vid.slice(-6))),
          frame_id: '',
          transform: {
            x: Number(opt.x) || 2000, y: Number(opt.y) || 1800,
            width: W, height: H, rotation: 0, z_index: Number(opt.zIndex) || 2,
            flip_horizontal: false, flip_vertical: false
          },
          status: 1, version: 1, created_by: 1, ext: {},
          asset: {
            asset_key: vid, asset_short_url: '', type: 2, generated_by: 1,
            meta: {
              natural_width: w, natural_height: h,
              mime: 'video/mp4', codec: String(opt.codec || 'h264'),
              duration: Number(opt.duration) || 0
            },
            ext: {}, status: 2,
            video_info: { vid: vid }
          }
        }
      }]
    }
  };

  const r = await api(ident, '/creativity/canvas_workspace/doc/actions', payload);
  const res = r.json && r.json.data && r.json.data.results && r.json.data.results[0];
  if (!r.json || r.json.code !== 0 || !res) {
    return { ok: false, reason: 'doc/actions 建节点失败 ' + r.status + ' ' + String(r.raw || '').slice(0, 160) };
  }
  /* WS_VERSION_FROM_ACTIONS：服务端在 doc/actions 响应里给 workspace_version，
     后面的 tool/exec 必须用它（+=1 / doc/get 的 version 都不对） */
  return {
    ok: true, id: id,
    version: String(res.current_version || '1'),
    workspaceVersion: String((r.json.data && r.json.data.workspace_version) || ''),
    item: res.result_item
  };
}

/* ─────────── 发起 4K 后处理 ─────────── */

async function request4K(ident, o) {
  const opt = o || {};
  const canvasId = String(opt.canvasId || '');
  const vid = String(opt.vid || '');
  const srcItemId = String(opt.sourceItemId || '');
  const srcVersion = String(opt.sourceVersion || '1');
  const quality = String(opt.quality || '4k');
  const convId = String(opt.conversationId || '');
  if (!canvasId || !vid || !srcItemId) return { ok: false, reason: '缺 canvasId / vid / sourceItemId' };

  const requestId = crypto.randomUUID();
  const newNodeId = itemId(String(opt.idgenSession || ''), 'proc');
  const w = quality === '4k' ? 2560 : (quality === '2k' ? 1706 : 1280);
  const h = Math.round(w * 9 / 16);

  /* ① 建「变清晰」节点 */
  const act = {
    req: {
      canvas_workspace_id: canvasId,
      workspace_version: String(opt.workspaceVersion || '1'),
      actions: [{
        type: 101, base_version: '0',
        target_item: {
          id: newNodeId, type: 2,
          title: '视频_变清晰_' + (quality === '4k' ? '4K 极清' : (quality === '2k' ? '2K 超清' : '1080p 高清')),
          frame_id: '',
          transform: {
            x: Number(opt.x) || 2400, y: Number(opt.y) || 300,
            width: w, height: h, rotation: 0, z_index: 1,
            flip_horizontal: false, flip_vertical: false
          },
          status: 1, version: 1, created_by: 2,
          source_item_ids: [srcItemId],
          ext: {
            canvas_video_processing: JSON.stringify({
              request_id: requestId, source_item_id: srcItemId,
              source_vid: vid, source_item_version: srcVersion,
              canvas_type: 51, target_resolution: quality
            })
          }
        }
      }]
    }
  };
  const r1 = await api(ident, '/creativity/canvas_workspace/doc/actions', act);
  if (!r1.json || r1.json.code !== 0) {
    return { ok: false, reason: '建变清晰节点失败 ' + r1.status + ' ' + String(r1.raw || '').slice(0, 160) };
  }
  /* WS_VERSION_FROM_ACTIONS：以服务端返回为准 */
  const wsAfterCreate = String((r1.json.data && r1.json.data.workspace_version) || '');

  /* CREATETHEN_UPDATE_103：生成流程是 101 建节点 → 103 更新节点 → 才 tool/exec。
     只建不更新，服务端没有快照 → 11904 canvas task submission returned no snapshot。
     这里照抄：把刚建的节点整体再提交一次（type 103, version+1）。 */
  let biding = act.req.actions[0].target_item;
  let wsSubmit = wsAfterCreate || String(opt.workspaceVersion || '1');
  try {
    const created = (r1.json.data && r1.json.data.results && r1.json.data.results[0] && r1.json.data.results[0].result_item) || null;
    if (created) {
      const upd = Object.assign({}, created);
      upd.id = created.id;
      upd.type = created.type || 2;
      upd.title = created.title || biding.title;
      upd.transform = created.transform || biding.transform;
      upd.status = created.status || 1;
      upd.version = (Number(created.version) || 1) + 1;      /* 103 必须 version+1 */
      upd.created_by = created.created_by || 2;
      upd.source_item_ids = created.source_item_ids || biding.source_item_ids;
      upd.source_item_version = created.source_item_version || biding.source_item_version;
      upd.ext = created.ext || biding.ext;
      upd.frame_id = created.frame_id || '';
      const u1 = await api(ident, '/creativity/canvas_workspace/doc/actions', {
        req: {
          canvas_workspace_id: canvasId,
          workspace_version: wsSubmit,
          actions: [{ type: 103, base_version: String(created.version), target_item: upd }]
        }
      });
      if (u1.json && u1.json.code === 0 && u1.json.data) {
        const it2 = (u1.json.data.results && u1.json.data.results[0] && u1.json.data.results[0].result_item) || null;
        if (it2) biding = it2;
        wsSubmit = String(u1.json.data.workspace_version || wsSubmit);
        _log('[4K] 节点已更新（103）ws=' + wsSubmit);
      } else {
        _log('[4K] 103 更新失败：' + u1.status + ' ' + String(u1.raw || '').slice(0, 160));
      }
    }
  } catch (e103) { _log('[4K] 103 异常：' + String((e103 && e103.message) || e103)); }

  /* ② 提交任务 */
  const execBody = {
    req: {
      canvas_workspace_id: canvasId,
      biding_item: biding,
      execute_request: {
        request_id: requestId,
        operation: {
          canvas_type: 51, generate_type: 1,
          attachments: [{ attachment_type: 2, video: { vid: vid } }],
          video_param: { duration: 0, ratio: '', target_resolution: quality }
        },
        canvas_context: {
          conversation_id: convId,
          trigger_scene: 'infinite_canvas_video_post_process'
        }
      },
      callback_args: crypto.randomUUID(),
      workspace_version: String(wsSubmit || '1')
    }
  };
  /* SNAP_DELAY：新画布刚建时服务端可能还没生成快照，等一下再提交 */
  await new Promise(function (r) { setTimeout(r, 3000); });
  /* EXEC_DEBUG */
  try { _log('[4K] exec body=' + JSON.stringify(execBody).slice(0, 1200)); } catch (e) { }
  const r2 = await api(ident, '/creativity/canvas_workspace/tool/exec', execBody);
  if (!r2.json || r2.json.code !== 0) {
    return { ok: false, reason: 'tool/exec 提交失败 ' + r2.status + ' ' + String(r2.raw || '').slice(0, 200), requestId, newNodeId };
  }
  _log('[4K] 已提交 requestId=' + requestId + ' 档位=' + quality);
  return { ok: true, requestId, newNodeId, docAction: r1.json, toolExec: r2.json };
}

/* ─────────── 轮询结果 ─────────── */

async function waitResult(ident, o) {
  const opt = o || {};
  const canvasId = String(opt.canvasId || '');
  const requestId = String(opt.requestId || '');
  const newNodeId = String(opt.newNodeId || '');
  const limitMs = Number(opt.timeoutMs) || 15 * 60 * 1000;
  const everyMs = Number(opt.intervalMs) || 3000;
  const prog = typeof opt.onProgress === 'function' ? opt.onProgress : () => { };
  const t0 = Date.now();

  while (Date.now() - t0 < limitMs) {
    const g = await docGet(ident, canvasId, { conversationId: opt.conversationId, itemIds: newNodeId ? [newNodeId] : [] });
    if (g.ok) {
      /* WAIT_BY_REQUESTID：服务端可能换节点键，按 requestId 在整张快照里找 */
      let it = (newNodeId && g.items[newNodeId]) || null;
      if (!it && requestId) {
        for (const id of Object.keys(g.items || {})) {
          const cand = g.items[id];
          const proc = cand && cand.ext && cand.ext.canvas_video_processing;
          if (!proc) continue;
          let pid = '';
          try { pid = String((typeof proc === 'string' ? JSON.parse(proc) : proc).request_id || ''); } catch (e) { }
          if (pid && pid === requestId) { it = cand; break; }
        }
      }
      if (it) {
        const a = it.asset || {};
        const meta = a.meta || {};
        const vi = a.video_info || {};
        let vmOk = false;
        try {
          const vm = vi.video_model ? (typeof vi.video_model === 'string' ? JSON.parse(vi.video_model) : vi.video_model) : null;
          vmOk = !!(vm && (Number(vm.status) === 10 || vm.status === 'success' || String(vm.message || '') === 'success'));
        } catch (e) { }
        if (Number(meta.natural_height) >= 2160 || Number(meta.natural_height) >= 1440 || (vmOk && vi.download_url)) {
          const url = String(vi.download_url || '');
          const vid = String(vi.vid || a.asset_key || '');
          _log('[4K] 完成 ' + meta.natural_width + 'x' + meta.natural_height + ' vid=' + vid);
          return {
            ok: true, vid: vid, url: url, poster: String(vi.poster_url || ''),
            width: Number(meta.natural_width) || 0, height: Number(meta.natural_height) || 0,
            duration: Number(meta.duration) || 0, item: it
          };
        }
        prog('生成中 ' + (meta.natural_height ? (meta.natural_height + 'p') : ''));
      }
    }
    await new Promise(r => setTimeout(r, everyMs));
  }
  return { ok: false, reason: '超时（' + Math.round(limitMs / 60000) + ' 分钟）没出结果', requestId };
}

/* ─────────── 一站式：把任意视频转 4K ─────────── */

async function to4K(o) {
  const opt = o || {};
  const prog = typeof opt.onProgress === 'function' ? opt.onProgress : () => { };
  const ident = identity(opt.userDataDir, opt.accountId);
  if (!ident.ok) return { ok: false, reason: ident.reason };

  /* TIERED_FALLBACK：三级兜底，能省则省
       ① 视频已在画布上 → 直接 4K（不建节点、不上传）
       ② 有 vid 但不在画布 → 只建一个引用节点（不传二进制）
       ③ 没有 vid（纯本地文件）→ 才上传 */

  let canvasId = String(opt.canvasId || '');
  let convId = String(opt.conversationId || '');
  let version = '1';
  let srcItemId = '';
  let srcVersion = '1';
  let vid = String(opt.vid || '');
  let tier = '';

  let idgenSession = '';
  if (canvasId) {
    const g0 = await docGet(ident, canvasId, { conversationId: convId, needIdgen: true });
    if (g0.ok) {
      version = g0.version || '1';
      idgenSession = String(g0.idgenSession || '');
      if (opt.sourceItemId && g0.items[opt.sourceItemId]) {
        srcItemId = String(opt.sourceItemId);
        srcVersion = String((g0.items[srcItemId] || {}).version || '1');
        vid = vid || String((((g0.items[srcItemId] || {}).asset) || {}).asset_key || '');
        tier = 'direct';
      } else if (vid) {
        const f = findItemByVid(g0.items, vid);
        if (f) { srcItemId = f.id; srcVersion = String(f.item.version || '1'); tier = 'direct'; }
      }
    }
  }

  /* 没有画布 → 先从账号窗口里找现成的（API 新建的画布不能提交任务） */
  if (!canvasId) {
    prog('找画布');
    const win = await findAccountWindowPage();
    const m = win ? /\/chat\/(\d+)/.exec(String(win.href || '')) : null;
    if (m && m[1]) {
      const cb = await canvasByConversation(ident, m[1]);
      if (cb.ok && cb.canvasId) {
        canvasId = cb.canvasId; convId = cb.conversationId;
        version = cb.version; idgenSession = cb.idgenSession || idgenSession;
        _log('[4K] 用窗口里的画布 ' + canvasId + '（来自会话 ' + convId + '）');
      }
    }
    if (!canvasId) {
      /* CANVAS_API_FIRST：素材登记补上后，API 建的画布已经能提交 4K，
         所以优先纯协议建（不依赖账号窗口） */
      prog('新建画布');
      const made = await createCanvas(ident, opt.canvasTitle || '4K 超清');
      if (made.ok) {
        canvasId = made.canvasId; convId = made.conversationId; version = made.version;
        const g3 = await docGet(ident, canvasId, { conversationId: convId, needIdgen: true });
        if (g3.ok) { idgenSession = String(g3.idgenSession || ''); version = g3.version || version; }
        _log('[4K] 新建画布 ' + canvasId + '（会话 ' + convId + '）');
      } else {
        /* 退路：账号窗口里点「创建新画布」 */
        const viaPage = await createCanvasViaPage(prog);
        if (viaPage.ok && viaPage.conversationId) {
          const cb2 = await canvasByConversation(ident, viaPage.conversationId);
          if (cb2.ok && cb2.canvasId) {
            canvasId = cb2.canvasId; convId = cb2.conversationId;
            version = cb2.version; idgenSession = cb2.idgenSession || idgenSession;
            _log('[4K] 用页面新建的画布 ' + canvasId);
          }
        }
      }
    }
    if (!canvasId) {
      return { ok: false, reason: '没找到可用的画布：在账号窗口打开豆包 → 进画布页，再点 4K' };
    }
    /* 新画布要再取一次 idgen_session */
    const g1 = await docGet(ident, canvasId, { conversationId: convId, needIdgen: true });
    if (g1.ok) { idgenSession = String(g1.idgenSession || ''); version = g1.version || version; }
  }
  _log('[4K] 画布=' + canvasId + ' 会话=' + convId + ' idgen=' + (idgenSession || '(空)'));

  /* ② 有 vid 但画布上没有 → 建引用节点（不传文件） */
  if (!srcItemId && vid) {
    prog('挂到画布');
    const add = await addCanvasItem(ident, {
      canvasId, workspaceVersion: version, vid: vid,
      width: Number(opt.width) || 720, height: Number(opt.height) || 1280,
      duration: Number(opt.duration) || 0, codec: String(opt.codec || 'h264'),
      title: opt.title || '', idgenSession: String(opt.idgenSession || '')
    });
    if (!add.ok) return { ok: false, reason: add.reason };
    srcItemId = add.id; srcVersion = '1';
    version = String(add.workspaceVersion || (Number(version) + 1));
    tier = 'reference';
  }

  /* ③ 连 vid 都没有 → 只能上传本地文件 */
  if (!srcItemId) {
    if (!opt.filePath) return { ok: false, reason: '既没有 vid 也没有本地文件，无法 4K' };
    prog('上传到豆包');
    const up = await uploadVideo(ident, opt.filePath, prog, { userDataDir: opt.userDataDir, accountId: opt.accountId, title: opt.title, canvasId: canvasId });
    if (!up.ok) return { ok: false, reason: up.reason };
    vid = up.vid;
    const add2 = await addCanvasItem(ident, {
      canvasId, workspaceVersion: version, vid: vid,
      width: up.width, height: up.height, duration: up.duration, codec: up.codec,
      title: opt.title || '', idgenSession: idgenSession
    });
    if (!add2.ok) return { ok: false, reason: add2.reason };
    srcItemId = add2.id; srcVersion = '1';
    version = String(add2.workspaceVersion || (Number(version) + 1));
    tier = 'upload';
    prog('上传完成');
  }

  /* VERSION_REFRESH：提交前刷新 version / 源节点版本，否则
     tool/exec 会回 11904「canvas task submission returned no snapshot」 */
  try {
    const g2 = await docGet(ident, canvasId, { conversationId: convId, needIdgen: true });
    if (g2.ok) {
      version = g2.version || version;
      if (!idgenSession) idgenSession = String(g2.idgenSession || '');
      const it2 = g2.items[srcItemId];
      if (it2) srcVersion = String(it2.version || srcVersion);
    }
  } catch (e) { }

  /* 发起 4K */
  prog('提交 4K 任务（' + tier + '）');
  const req = await request4K(ident, {
    canvasId, vid, sourceItemId: srcItemId, sourceVersion: srcVersion,
    quality: opt.quality || '4k',
    conversationId: convId,
    idgenSession: idgenSession,
    workspaceVersion: version
  });
  if (!req.ok) return { ok: false, reason: req.reason, canvasId, conversationId: convId };

  const res = await waitResult(ident, {
    canvasId, requestId: req.requestId, newNodeId: req.newNodeId,
    conversationId: convId,
    timeoutMs: opt.timeoutMs, intervalMs: opt.intervalMs, onProgress: prog
  });
  if (!res.ok) {
    return Object.assign({ ok: false }, res, { canvasId, conversationId: convId, requestId: req.requestId, newNodeId: req.newNodeId, tier });
  }

  return Object.assign({
    ok: true, tier, canvasId, conversationId: convId,
    sourceItemId: srcItemId, requestId: req.requestId, newNodeId: req.newNodeId
  }, res);
}

module.exports = {
  setLogger, identity, api, docGet, abilityDetail, findItemByVid,
  uploadVideo, addCanvasItem, request4K, waitResult, to4K, createCanvas, canvasByConversation, findAccountWindowPage, createCanvasViaPage
};
