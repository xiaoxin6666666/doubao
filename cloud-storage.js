
















'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const zlib = require('zlib');

const PROVIDERS = [
  {
    id: 'ali-oss',
    name: '阿里云 OSS',
    signer: 'oss-v1',
        bucketNote: "需要桶权限：程序会先查桶在不在，缺了才建（子账号要有 oss:PutBucket，没有就控制台手动建）",
fields: [
      { key: 'accessKeyId', label: 'AccessKey ID', placeholder: 'LTAI…' },
      { key: 'accessKeySecret', label: 'AccessKey Secret', secret: true },
      { key: 'bucket', label: 'Bucket 名（可留空）', placeholder: '留空就自动起名并自动建桶' },
      {
        key: 'region', label: '地域', type: 'select', def: 'oss-cn-hangzhou.aliyuncs.com',
        options: [
          ['oss-cn-hangzhou.aliyuncs.com', '华东1（杭州）'],
          ['oss-cn-shanghai.aliyuncs.com', '华东2（上海）'],
          ['oss-cn-beijing.aliyuncs.com', '华北2（北京）'],
          ['oss-cn-shenzhen.aliyuncs.com', '华南1（深圳）'],
          ['oss-cn-chengdu.aliyuncs.com', '西南1（成都）'],
          ['oss-cn-zhangjiakou.aliyuncs.com', '华北3（张家口）'],
          ['oss-cn-hongkong.aliyuncs.com', '香港']
        ]
      },
      { key: 'publicDomain', label: '访问域名', advanced: true, placeholder: '留空自动用默认域名' }
    ]
  },
  {
    id: 'tencent-cos',
    name: '腾讯云 COS',
    signer: 'cos-v5',
        bucketNote: "需要桶权限：子账号要有 PutBucket；没有的话在控制台手动建一个（名字必须带 APPID）",
fields: [
      { key: 'secretId', label: 'SecretId', placeholder: 'AKID…' },
      { key: 'secretKey', label: 'SecretKey', secret: true },
      { key: 'bucket', label: 'Bucket 名（必须带 APPID）', placeholder: '形如 mybucket-1250000000，控制台首页可见' },
      {
        key: 'region', label: '地域', type: 'select', def: 'ap-guangzhou',
        options: [
          ['ap-guangzhou', '广州'], ['ap-shanghai', '上海'], ['ap-beijing', '北京'],
          ['ap-chengdu', '成都'], ['ap-nanjing', '南京'], ['ap-hongkong', '香港'],
          ['ap-singapore', '新加坡']
        ]
      },
      { key: 'publicDomain', label: '访问域名', advanced: true, placeholder: '留空自动用默认域名' }
    ]
  },
  {
    id: 'qiniu',
    name: '七牛云 Kodo',
    signer: 'qiniu-token',
        bucketNote: "需要你在七牛控制台先建好空间（七牛的建空间接口暂未接入），再填空间名和访问域名",
fields: [
      { key: 'accessKey', label: 'AccessKey', placeholder: '七牛 AK' },
      { key: 'secretKey', label: 'SecretKey', secret: true },
      { key: 'bucket', label: '空间名（可留空自动生成）', placeholder: '留空就自动起名并自动建桶' },
      {
        key: 'region', label: '存储区域', type: 'select', def: 'upload.qiniup.com',
        options: [
          ['upload.qiniup.com', '华东'], ['upload-z1.qiniup.com', '华北'],
          ['upload-z2.qiniup.com', '华南'], ['upload-na0.qiniup.com', '北美'],
          ['upload-as0.qiniup.com', '东南亚']
        ]
      },
      { key: 'publicDomain', label: '访问域名（可留空）', placeholder: '留空自动用七牛默认域名' }
    ]
  },
  {
    id: 'bitiful',
    name: '缤纷云 S4',
    signer: 's3-v4',
        bucketNote: "需要你在缤纷云控制台先建好桶（子账号默认没有建桶权限），再填桶名",
fields: [
      { key: 'accessKeyId', label: 'accessKey（子账户）', placeholder: '子账户 → accessKey' },
      { key: 'accessKeySecret', label: 'secretKey（子账户）', secret: true, placeholder: '和 accessKey 一对' },
      { key: 'bucket', label: 'Bucket 名', placeholder: '你在缤纷云建的桶名' },
      { key: 'region', label: 'Region', def: 'cn-east-1', placeholder: 'cn-east-1' },
      { key: 'endpoint', label: 'Endpoint', def: 'https://s3.bitiful.net', placeholder: 'https://s3.bitiful.net', advanced: true },
      { key: 'publicDomain', label: '访问域名', placeholder: '控制台里这个桶的 CDN 域名', advanced: false },
      { key: 'style', label: '寻址方式', type: 'select', def: 'path', advanced: true,
        options: [["path", "路径式（默认，s3.x/桶/键）"], ["virtual", "虚拟主机式（桶.s3.x/键）"]] }
    ]
  },
];


function cfgPath(userDataDir) {
  return path.join(userDataDir, "cloud-storage.json");
}

function readRaw(userDataDir) {
  try {
    const p = cfgPath(userDataDir);
    if (!fs.existsSync(p)) return { active: "", items: {} };
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    return { active: String(j.active || ""), items: (j && j.items) || {} };
  } catch (e) {
    return { active: "", items: {} };
  }
}

function loadConfig(userDataDir, safeStorage) {
  const raw = readRaw(userDataDir);
  const out = { active: raw.active, items: {} };
  for (const id of Object.keys(raw.items)) {
    const item = raw.items[id] || {};
    const fields = Object.assign({}, item.fields || {});
    for (const k of Object.keys(fields)) {
      const v = String(fields[k] || "");
      if (v.indexOf("enc:v1:") === 0) {
        try {
          const buf = Buffer.from(v.slice(7), "base64");
          fields[k] = (safeStorage && safeStorage.isEncryptionAvailable()) ? safeStorage.decryptString(buf) : buf.toString("utf8");
        } catch (e) { fields[k] = ""; }
      }
    }
    out.items[id] = {
      provider: String(item.provider || ""),
      label: String(item.label || ""),
      enabled: item.enabled === true,
      fields
    };
  }
  return out;
}

function saveConfig(userDataDir, safeStorage, cfg) {
  const items = {};
  const src = (cfg && cfg.items) || {};
  const SENSITIVE = /(key|secret|token)/i;
  for (const id of Object.keys(src)) {
    const item = src[id] || {};
    const fields = {};
    for (const k of Object.keys(item.fields || {})) {
      let v = String(item.fields[k] || "");
      if (SENSITIVE.test(k)) v = v.trim();
      if (!v) { fields[k] = ""; continue; }
      if (SENSITIVE.test(k) && v.indexOf("enc:v1:") !== 0) {
        try {
          const enc = (safeStorage && safeStorage.isEncryptionAvailable())
            ? safeStorage.encryptString(v).toString("base64")
            : Buffer.from(v, "utf8").toString("base64");
          fields[k] = "enc:v1:" + enc;
        } catch (e) { fields[k] = ""; }
      } else {
        fields[k] = v;
      }
    }
    items[id] = { provider: String(item.provider || ""), label: String(item.label || ""), enabled: item.enabled === true, fields };
  }
  const payload = { active: String((cfg && cfg.active) || ""), items };
  const p = cfgPath(userDataDir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(payload, null, 2), "utf8");
  return payload;
}


function request(urlStr, opts, body) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(new Error('地址不合法：' + urlStr)); }
    
    const mod = u.protocol === 'http:' ? require('http') : https;
    const req = mod.request({
      protocol: u.protocol,
      hostname: u.hostname,
      port: u.port || (u.protocol === 'http:' ? 80 : 443),
      path: u.pathname + (u.search || ''),
      method: opts.method || 'PUT',
      headers: opts.headers || {},
      timeout: 30000
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
      });
    });
    req.on('timeout', () => req.destroy(new Error('请求超时（30 秒）')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function gmtdatetime(d) {
  return (d || new Date()).toUTCString();
}
function hmacSha1(key, data) { return crypto.createHmac('sha1', key).update(data).digest(); }
function sha256hex(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'); }







function ossRegionId(fieldRegion) {
  let r = String(fieldRegion || '').trim().toLowerCase();
  r = r.replace(/^https?:\/\//, '').replace(/\/$/, '');
  r = r.replace(/\.aliyuncs\.com$/, '');
  r = r.replace(/^oss-/, '');
  return r || "cn-hangzhou";
}

function ossV4Headers(method, canonicalUri, accessKeyId, secret, regionId, contentType, extraHeaders, canonicalQuery) {
  const now = new Date();
  const iso = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const datetime = iso.slice(0, 15) + "Z";
  const date = datetime.slice(0, 8);
  const scope = date + "/" + regionId + "/oss/aliyun_v4_request";
  const hdrs = Object.assign({}, extraHeaders || {});
  hdrs["x-oss-content-sha256"] = "UNSIGNED-PAYLOAD";
  hdrs["x-oss-date"] = datetime;
  if (contentType) hdrs["content-type"] = contentType;

  const names = Object.keys(hdrs).map(k => k.toLowerCase()).sort();
  const canonicalHeaders = names.map(k => {
    const raw = hdrs[Object.keys(hdrs).find(x => x.toLowerCase() === k)];
    return k + ":" + String(raw == null ? "" : raw).trim();
  }).join("\n") + "\n";

  const canonicalRequest = [method, canonicalUri, canonicalQuery || "", canonicalHeaders, "", "UNSIGNED-PAYLOAD"].join("\n");
  const crHash = sha256hex(Buffer.from(canonicalRequest, "utf8"));
  const stringToSign = ["OSS4-HMAC-SHA256", datetime, scope, crHash].join("\n");

  const k1 = hmacSha256("aliyun_v4" + secret, date);
  const k2 = hmacSha256(k1, regionId);
  const k3 = hmacSha256(k2, "oss");
  const k4 = hmacSha256(k3, "aliyun_v4_request");
  const signature = hmacSha256(k4, stringToSign).toString("hex");

  const authorization = "OSS4-HMAC-SHA256 Credential=" + accessKeyId + "/" + scope + ",Signature=" + signature;
  return {
    headers: Object.assign({}, hdrs, {
      "Authorization": authorization,
      "Date": now.toUTCString()
    }),
    debug: { canonicalRequest: canonicalRequest, stringToSign: stringToSign, signature: signature, scope: scope }
  };
}

function hmacSha256(key, data) {
  return crypto.createHmac("sha256", key).update(data).digest();
}


async function putOss(cfg, key, buf, mime) {
  const f = cfg.fields;
  const bucket = String(f.bucket || '').trim();
  const regionHost = String(f.region || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (!bucket || !regionHost) throw new Error('阿里云 OSS：bucket / 地域没填');
  const regionId = ossRegionId(regionHost);
  const ctype = mime || "application/octet-stream";
  const canonicalUri = '/' + bucket + '/' + key.split('/').map(encodeURIComponent).join('/');
  const sig = ossV4Headers("PUT", canonicalUri, f.accessKeyId, f.accessKeySecret, regionId, ctype);
  const url = 'https://' + bucket + '.' + regionHost + '/' + key.split('/').map(encodeURIComponent).join('/');
  const headers = Object.assign({}, sig.headers, { "Content-Length": buf.length });
  const r = await request(url, { method: "PUT", headers: headers }, buf);
  if (r.status >= 300) {
    const txt = r.body.toString('utf8');
    throw new Error('OSS ' + r.status + '：' + txt.slice(0, 400) + (r.status === 403 ? ('\n[我方签名] ' + sig.debug.stringToSign.replace(/\n/g, ' | ')) : ''));
  }
  return publicUrl(cfg, key, 'https://' + bucket + '.' + regionHost + '/');
}




function assertCosBucket(bucket) {
  const b = String(bucket || "").trim();
  if (!b) throw new Error("腾讯云 COS：Bucket 名必须带 APPID，形如 mybucket-1250000000（桶名在 COS 控制台首页能看到）");
  if (!/-\d{6,}$/.test(b)) throw new Error("腾讯云 COS 的 Bucket 名要带 APPID：你现在填的是「" + b + "」，正确形如 mybucket-1250000000");
  return b;
}


function cosSafeEncode(v) {
  return encodeURIComponent(String(v))
    .replace(/!/g, "%21").replace(/'/g, "%27")
    .replace(/\(/g, "%28").replace(/\)/g, "%29")
    .replace(/\*/g, "%2A");
}

function cosAuth(method, pathname, host, secretId, secretKey, headersObj) {
  secretId = String(secretId || "").trim();
  secretKey = String(secretKey || "").trim();
  const now = Math.floor(Date.now() / 1000);
  const keyTime = now + ";" + (now + 3600);
  const signKey = hmacSha1(String(secretKey || "").trim(), keyTime).toString("hex");
  const names = Object.keys(headersObj).map(k => k.toLowerCase()).sort();
  const formatHeaders = names.map(k => {
    const rawKey = Object.keys(headersObj).find(x => x.toLowerCase() === k);
    return k + "=" + cosSafeEncode(headersObj[rawKey]);
  }).join("&");
  const signedHeaderList = names.join(";");
  
  const formatString = String(method).toLowerCase() + "\n" + pathname + "\n" + "" + "\n" + formatHeaders + "\n";
  const formatHash = crypto.createHash("sha1").update(formatString).digest("hex");
  const stringToSign = "sha1\n" + keyTime + "\n" + formatHash + "\n";
  const signature = crypto.createHmac("sha1", signKey).update(stringToSign).digest("hex");
  cosAuth.last = { formatString: formatString, stringToSign: stringToSign, signKey: signKey, signature: signature, signedHeaderList: signedHeaderList };
  return "q-sign-algorithm=sha1&q-ak=" + secretId +
    "&q-sign-time=" + keyTime + "&q-key-time=" + keyTime +
    "&q-header-list=" + signedHeaderList + "&q-url-param-list=" +
    "&q-signature=" + signature;
}

async function putCos(cfg, key, buf, mime) {
  const f = cfg.fields;
  const bucket = assertCosBucket(f.bucket);
  const region = String(f.region || "").trim();
  if (!region) throw new Error("腾讯云 COS：地域没选");
  const host = bucket + ".cos." + region + ".myqcloud.com";
  const ctype = mime || "application/octet-stream";
  const pathname = "/" + key.split("/").map(encodeURIComponent).join("/");
  const auth = cosAuth("PUT", pathname, host, f.secretId, f.secretKey, {
    "host": host,
    "content-type": ctype,
    "content-length": String(buf.length)
  });
  const authDebug = cosAuth.last || {};
  const r = await request("https://" + host + pathname, {
    method: "PUT",
    headers: {
      "Authorization": auth,
      "Host": host,
      "Content-Type": ctype,
      "Content-Length": buf.length
    }
  }, buf);
  if (r.status >= 300) {
    const txt = r.body.toString("utf8");
    
    throw new Error("COS " + r.status + "：[我方] " + JSON.stringify(authDebug) + "\n[服务端] " + txt.slice(0, 1200));
  }
  return publicUrl(cfg, key, "https://" + host + "/");
}












function qnQiniuAuth(method, host, pathWithQuery, ak, sk, contentType, body) {
  let data = String(method).toUpperCase() + " " + pathWithQuery + "\nHost: " + host;
  if (contentType) data += "\nContent-Type: " + contentType;
  data += "\n\n";
  if (contentType && contentType !== "application/octet-stream" && body) data += body;
  const sign = b64url(hmacSha1(String(sk || "").trim(), data));
  return "Qiniu " + String(ak || "").trim() + ":" + sign;
}

function qnRegionId(uploadHost) {
  const h = String(uploadHost || "").toLowerCase();
  if (h.indexOf("z1") >= 0) return "z1";
  if (h.indexOf("z2") >= 0) return "z2";
  if (h.indexOf("na0") >= 0) return "na0";
  if (h.indexOf("as0") >= 0) return "as0";
  return "z0";
}

function qnToken(ak, sk, signingStr) {
  return hmacSha1(String(sk || "").trim(), signingStr).toString("base64")
    .replace(/\+/g, "-").replace(/\//g, "_");
}






async function qnDefaultDomain(cfg) {
  const f = cfg.fields || {};
  const bucket = String(f.bucket || "").trim();
  const ak = String(f.accessKey || "").trim();
  const sk = String(f.secretKey || "").trim();
  const path = "/v3/domains";
  const query = "?tbl=" + encodeURIComponent(bucket);
  const authHeader = qnQiniuAuth("POST", "uc.qiniu.com", path + query, ak, sk, "", "");
  const r = await request("https://uc.qiniu.com" + path + query, { method: "POST", headers: { "Authorization": authHeader, "Content-Length": 0 } }, null);
  if (r.status >= 300) throw new Error("取七牛默认域名失败 " + r.status + "：" + r.body.toString("utf8").slice(0, 160));
  const arr = JSON.parse(r.body.toString("utf8") || "[]");
  const dom = (Array.isArray(arr) && arr[0] && arr[0].domain) ? arr[0].domain : "";
  if (!dom) throw new Error("七牛这个空间没有可用默认域名，请在七牛控制台绑定一个访问域名再填进来");
  return dom;
}

async function putQiniu(cfg, key, buf, mime) {
  const f = cfg.fields;
  const bucket = String(f.bucket || "").trim();
  if (!bucket) throw new Error("七牛：空间名是空的");
  const uploadHost = (String(f.region || "").trim().replace(/^https?:\/\//, "").replace(/\/$/, "")) || "upload.qiniup.com";
  const putPolicy = JSON.stringify({ scope: bucket + ":" + key, deadline: Math.floor(Date.now() / 1000) + 3600 });
  const encodedPolicy = b64url(Buffer.from(putPolicy, "utf8"));
  const sign = b64url(hmacSha1(String(f.secretKey || "").trim(), encodedPolicy));
  const token = String(f.accessKey || "").trim() + ":" + sign + ":" + encodedPolicy;

  const boundary = "----huabu" + crypto.randomBytes(8).toString("hex");
  const parts = [];
  const push = (str) => parts.push(Buffer.from(str, "utf8"));
  push("--" + boundary + "\r\nContent-Disposition: form-data; name=\"token\"\r\n\r\n" + token + "\r\n");
  push("--" + boundary + "\r\nContent-Disposition: form-data; name=\"key\"\r\n\r\n" + key + "\r\n");
  push("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + key.split("/").pop() + "\"\r\nContent-Type: " + (mime || "application/octet-stream") + "\r\n\r\n");
  parts.push(buf);
  push("\r\n--" + boundary + "--\r\n");
  const body = Buffer.concat(parts);

  const r = await request("https://" + uploadHost + "/", {
    method: "POST",
    headers: { "Content-Type": "multipart/form-data; boundary=" + boundary, "Content-Length": body.length }
  }, body);
  if (r.status >= 300) {
    const txt = r.body.toString("utf8");
    if (/bad token|BadToken/i.test(txt)) {
      const akFp = String(f.accessKey || "").trim().slice(0, 6) + "…" + String(f.accessKey || "").trim().slice(-4);
      throw new Error("七牛上传凭证被拒（401 BadToken）：这对 AK/SK 七牛不认（AK=" + akFp + "）。请去 portal.qiniu.com/user/key 复制同一对「账号密钥」重填。原文：" + txt.slice(0, 120));
    }
    throw new Error("七牛上传失败 " + r.status + "：" + txt.slice(0, 240));
  }

  
  if (!String(f.publicDomain || "").trim()) {
    throw new Error("七牛文件已上传成功，但没填「访问域名」。去七牛控制台 → 这个空间 → 域名管理，复制那个「测试域名 / 绑定域名」，粘贴到「访问域名」里再保存。");
  }
  return publicUrl(cfg, key, "");
}




function aws4Sign(opts, accessKeyId, secretAccessKey) {
  const aws4 = require("aws4");
  
  return aws4.sign(opts, {
    accessKeyId: String(accessKeyId || "").trim(),
    secretAccessKey: String(secretAccessKey || "").trim()
  });
}

async function putS3(cfg, key, buf, mime) {
  const f = cfg.fields;
  const endpoint = String(f.endpoint || "").trim().replace(/\/$/, "");
  if (!endpoint) throw new Error("S3：Endpoint 没填（缤纷云填 https://s3.bitiful.net）");
  const u = new URL(endpoint);
  const bucket = String(f.bucket || "").trim();
  if (!bucket) throw new Error("S3：Bucket 名没填");
  const region = String(f.region || "us-east-1").trim();
  const style = String(f.style || "path");
  const keyPath = key.split("/").map(encodeURIComponent).join("/");
  const ctype = mime || "application/octet-stream";

  
  const viaHost = style === "virtual";
  const host = viaHost ? (bucket + "." + u.hostname + (u.port ? (":" + u.port) : "")) : u.hostname + (u.port ? (":" + u.port) : "");
  const path = viaHost ? ("/" + keyPath) : ("/" + bucket + "/" + keyPath);

  const req = aws4Sign({
    host: host,
    path: path,
    method: "PUT",
    service: "s3",
    region: region,
    body: buf,
    headers: {
      "Content-Type": ctype,
      "Content-Length": String(buf.length),
      "x-amz-acl": "public-read"   
    },
    pathStyle: !viaHost
  }, f.accessKeyId, f.accessKeySecret);

  const url = u.protocol + "//" + req.host + req.path;
  const r = await request(url, { method: "PUT", headers: req.headers }, buf);
  if (r.status >= 300) {
    const txt = r.body.toString("utf8");
    throw new Error("S3 " + r.status + "：[aws4 签名] " + JSON.stringify({ host: req.host, path: req.path, region: region, style: style }) +
      "；服务端：" + txt.slice(0, 500));
  }
  return publicUrl(cfg, key, endpoint + "/");
}

function publicUrl(cfg, key, fallback) {
  const f = cfg.fields || {};
  const provider = cfg.provider || "";
  const enc = key.split("/").map(encodeURIComponent).join("/");

  
  
  
  
  if (provider === "bitiful" || provider === "s3-generic") {
    const style = String(f.style || "path");
    const base = String(f.publicDomain || "").trim();
    const isObjectHost = !base || /s3\.bitiful\.net|amazonaws\.com|aliyuncs\.com|myqcloud\.com|clouddn\.com/i.test(base);
    if (base && !isObjectHost) return base.replace(/\/+$/, "") + "/" + enc;   
    const ep = String(f.endpoint || "https://s3.bitiful.net").trim().replace(/\/+$/, "");
    const bucket = String(f.bucket || "").trim();
    if (style === "virtual" && bucket) {
      const u = new URL(ep);
      return u.protocol + "//" + bucket + "." + u.hostname + (u.port ? (":" + u.port) : "") + "/" + enc;
    }
    return ep + "/" + (bucket ? bucket + "/" : "") + enc;
  }

  let base2 = String(f.publicDomain || "").trim() || fallback;
  if (!base2) throw new Error("七牛：必须填「访问域名」才能拼出访问地址");
  if (provider === "qiniu" && /^https:\/\//i.test(base2) && /clouddn\.com|hb-bkt\./i.test(base2)) base2 = base2.replace(/^https:/i, "http:");
  if (!/^https?:\/\//i.test(base2)) base2 = (provider === "qiniu" ? "http://" : "https://") + base2;
  if (!base2.endsWith("/")) base2 += "/";
  return base2 + enc;
}


function signerOf(providerId) {
  const p = PROVIDERS.find(x => x.id === providerId);
  return p ? p.signer : 's3-v4';   
}

async function uploadBuffer(item, key, buf, mime) {
  if (!item) throw new Error('没有这个云端配置');
  
  item.fields = item.fields || {};
  if (!String(item.fields.bucket || '').trim() && item.provider !== 'tencent-cos') item.fields.bucket = 'huabu-' + Math.random().toString(36).slice(2, 8);
  if (!item.__bucketReady) {
    await ensureBucket(item);
    item.__bucketReady = true;
  }
  const provider = item.provider || 's3-generic';
  const signer = signerOf(provider);
  if (signer === 'oss-v1') return putOss(item, key, buf, mime);
  if (signer === 'cos-v5') return putCos(item, key, buf, mime);
  if (signer === 'qiniu-token') return putQiniu(item, key, buf, mime);
  return putS3(item, key, buf, mime);
}


async function testConnection(userDataDir, safeStorage, id) {
  const cfg = loadConfig(userDataDir, safeStorage);
  const item = cfg.items[id];
  if (!item) return { ok: false, message: '这个配置不存在' };
  
  item.fields = item.fields || {};
  if (!String(item.fields.bucket || '').trim() && item.provider !== 'tencent-cos') {
    item.fields.bucket = 'huabu-' + Math.random().toString(36).slice(2, 8);
    try { saveConfig(userDataDir, safeStorage, cfg); } catch (e) { }
  }
  try {
    await ensureBucket(item);
  } catch (eB) {
    return { ok: false, message: String((eB && eB.message) || eB) };
  }
  const key = 'huabu-test/' + Date.now() + '.txt';
  const buf = Buffer.from('huabu cloud storage test ' + new Date().toISOString(), 'utf8');
  try {
    const url = await uploadBuffer(item, key, buf, 'text/plain; charset=utf-8');
    
    
    let readable = true;
    let readMsg = "";
    try {
      const g = await request(url, { method: "GET" }, null);
      if (g.status >= 400) {
        readable = false;
        readMsg = "上传成功，但链接打不开（HTTP " + g.status + "）。原因：这个桶没开公共读，或账号开了「阻止公共访问」。\n" +
          "解决：OSS 控制台 → 桶「" + String((item.fields || {}).bucket || "") + "」→ 权限控制 → 关闭「阻止公共访问」→ 读写权限改成「公共读」。";
      }
    } catch (eR) {
      readMsg = "上传成功，但自检读取失败： " + String((eR && eR.message) || eR);
    }
    if (!readable) return { ok: false, message: readMsg, url: url, uploaded: true };
    return { ok: true, message: '上传成功且链接可访问：' + url, url: url };
  } catch (e) {
    return { ok: false, message: String((e && e.message) || e) };
  }
}


function activeItem(userDataDir, safeStorage) {
  const cfg = loadConfig(userDataDir, safeStorage);
  const item = cfg.items[cfg.active];
  return (item && item.enabled) ? item : null;
}


function cloudOn(userDataDir, safeStorage) {
  return !!activeItem(userDataDir, safeStorage);
}










let lastBucketWarn = "";
async function ensureBucket(cfg) {
  const provider = cfg.provider || 's3-generic';
  const f0 = cfg.fields || {};
  const bucket = String(f0.bucket || '').trim();
  if (!bucket) throw new Error('桶名是空的');

  if (provider === 'ali-oss') {
    const regionHost = String(f0.region || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
    const regionId0 = ossRegionId(regionHost);
    
    try {
      const sig0 = ossV4Headers("GET", "/" + bucket + "/", f0.accessKeyId, f0.accessKeySecret, regionId0, "", {}, "acl");
      const r0 = await request("https://" + bucket + "." + regionHost + "/?acl", { method: "GET", headers: sig0.headers }, null);
      if (r0.status >= 200 && r0.status < 300) return true;
      if (r0.status !== 404) {
        const t0 = r0.body.toString("utf8");
        if (!/NoSuchBucket/i.test(t0)) return true;   
      }
    } catch (_e0) { }
    const regionId = ossRegionId(regionHost);
    const canonicalUri = '/' + bucket + '/';
    const sig = ossV4Headers("PUT", canonicalUri, f0.accessKeyId, f0.accessKeySecret, regionId, "", { "x-oss-acl": "public-read" });
    const r = await request('https://' + bucket + '.' + regionHost + '/', {
      method: 'PUT',
      headers: Object.assign({}, sig.headers, { "Content-Length": 0 })
    }, null);
    if (r.status >= 200 && r.status < 300) return true;
    const txt = r.body.toString('utf8');
    if (/BucketAlreadyOwnedByYou/i.test(txt)) return true;
    if (/BucketAlreadyExists/i.test(txt)) throw new Error('桶名「' + bucket + '」已被别人占用（OSS 桶名全球唯一），换一个名字再试');
    if (r.status === 403 && /SignatureDoesNotMatch/i.test(txt)) {
      throw new Error('签名不匹配（OSS V4）。请确认：① 地域选的是桶实际所在地域；② AccessKey 有 oss:PutBucket / oss:PutObject 权限；③ 若用子账号请给对应 RAM 策略。服务端回：' + txt.slice(0, 260));
    }
    if (r.status === 403) {
      
      return true;
    }
    throw new Error('建桶失败 OSS ' + r.status + '：' + txt.slice(0, 260));
  }

  if (provider === 'tencent-cos') {
    const bucket2 = assertCosBucket(bucket);
    const region2 = String(f0.region || "").trim();
    if (!region2) throw new Error("腾讯云 COS：地域没选");
    const host2 = bucket2 + ".cos." + region2 + ".myqcloud.com";
    const auth2 = cosAuth("PUT", "/", host2, f0.secretId, f0.secretKey, {
      "host": host2,
      "content-length": "0"
    });
    const r2 = await request("https://" + host2 + "/", {
      method: "PUT",
      headers: { "Authorization": auth2, "Host": host2, "Content-Length": 0 }
    }, null);
    if (r2.status >= 200 && r2.status < 300) return true;
    const txt2 = r2.body.toString("utf8");
    if (/BucketAlreadyExists|BucketAlreadyOwnedByYou|already exist/i.test(txt2)) return true;
    
    
    return true;
  }
  if (provider === 'qiniu') {
    
    
    return true;
  }

  
  const endpoint = String(f0.endpoint || '').replace(/\/$/, '');
  if (!endpoint) throw new Error('S3：Endpoint 没填');
  const u = new URL(endpoint);
  const region = String(f0.region || 'us-east-1');
  const canonicalUri = '/' + bucket;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const emptyHash = sha256hex(Buffer.alloc(0));
  const canonicalHeaders = 'host:' + u.host + '\n' + 'x-amz-content-sha256:' + emptyHash + '\n' + 'x-amz-date:' + amzDate + '\n';
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = 'PUT\n' + canonicalUri + '\n\n' + canonicalHeaders + '\n' + signedHeaders + '\n' + emptyHash;
  const scope = dateStamp + '/' + region + '/s3/aws4_request';
  const stringToSign = 'AWS4-HMAC-SHA256\n' + amzDate + '\n' + scope + '\n' + sha256hex(Buffer.from(canonicalRequest, 'utf8'));
  const kDate = crypto.createHmac('sha256', 'AWS4' + f0.accessKeySecret).update(dateStamp).digest();
  const kRegion = crypto.createHmac('sha256', kDate).update(region).digest();
  const kService = crypto.createHmac('sha256', kRegion).update('s3').digest();
  const kSigning = crypto.createHmac('sha256', kService).update('aws4_request').digest();
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  const auth = 'AWS4-HMAC-SHA256 Credential=' + f0.accessKeyId + '/' + scope + ', SignedHeaders=' + signedHeaders + ', Signature=' + signature;
  const r = await request(endpoint + canonicalUri, {
    method: 'PUT',
    headers: { 'Authorization': auth, 'x-amz-content-sha256': emptyHash, 'x-amz-date': amzDate, 'Content-Length': 0 }
  }, null);
  if (r.status >= 200 && r.status < 300) return true;
  const txt = r.body.toString('utf8');
  if (r.status === 409 || /BucketAlreadyExists|BucketAlreadyOwnedByYou/i.test(txt)) return true;
  return true;   
}


function fetchBuffer(url) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error('地址不合法：' + url)); }
    const mod = u.protocol === 'http:' ? require('http') : https;
    const req = mod.request({
      hostname: u.hostname, port: u.port || (u.protocol === "http:" ? 80 : 443),
      path: u.pathname + (u.search || ""), method: "GET", timeout: 60000
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        return fetchBuffer(res.headers.location).then(resolve, reject);
      }
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => {
        if (res.statusCode >= 300) return reject(new Error("下载失败 HTTP " + res.statusCode));
        resolve({ buf: Buffer.concat(chunks), mime: String(res.headers["content-type"] || "") });
      });
    });
    req.on("timeout", () => req.destroy(new Error("下载超时")));
    req.on("error", reject);
    req.end();
  });
}






async function setObjectPublic(cfg, key) {
  const f = cfg.fields || {};
  if ((cfg.provider || "") !== "ali-oss") throw new Error("只处理阿里云 OSS");
  const bucket = String(f.bucket || "").trim();
  const regionHost = String(f.region || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const regionId = ossRegionId(regionHost);
  const uriKey = key.split("/").map(encodeURIComponent).join("/");
  const canonicalUri = "/" + bucket + "/" + uriKey;
  const sig = ossV4Headers("PUT", canonicalUri, f.accessKeyId, f.accessKeySecret, regionId, "", { "x-oss-object-acl": "public-read" }, "acl");
  const url = "https://" + bucket + "." + regionHost + "/" + uriKey + "?acl";
  const r = await request(url, { method: "PUT", headers: Object.assign({}, sig.headers, { "Content-Length": 0 }) }, null);
  if (r.status >= 300) throw new Error("改 ACL 失败 " + r.status + "：" + r.body.toString("utf8").slice(0, 200));
  return true;
}






async function diagnoseOss(cfg) {
  const f = cfg.fields || {};
  const bucket = String(f.bucket || "").trim();
  const regionHost = String(f.region || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const regionId = ossRegionId(regionHost);
  const base = "https://" + bucket + "." + regionHost + "/";
  const out = { bucket: bucket, region: regionId, acl: null, publicBlock: null, errors: [] };

  
  try {
    const sig1 = ossV4Headers("GET", "/" + bucket + "/", f.accessKeyId, f.accessKeySecret, regionId, "", {}, "acl");
    const r1 = await request(base + "?acl", { method: "GET", headers: sig1.headers }, null);
    if (r1.status < 300) {
      const m = /<Grant>([\s\S]*?)<\/Grant>/i.exec(r1.body.toString("utf8"));
      out.acl = m ? m[1].replace(/\s+/g, " ").trim().slice(0, 200) : r1.body.toString("utf8").slice(0, 200);
    } else {
      out.errors.push("?acl " + r1.status + " " + r1.body.toString("utf8").slice(0, 120));
    }
  } catch (e) { out.errors.push("?acl " + String(e.message || e)); }

  
  try {
    const sig2 = ossV4Headers("GET", "/" + bucket + "/", f.accessKeyId, f.accessKeySecret, regionId, "", {}, "publicAccessBlock");
    const r2 = await request(base + "?publicAccessBlock", { method: "GET", headers: sig2.headers }, null);
    if (r2.status < 300) {
      const txt = r2.body.toString("utf8");
      out.publicBlock = /<BlockPublicAccess>true<\/BlockPublicAccess>/i.test(txt) ? "已开启（禁止任何公共读）" : (txt.replace(/\s+/g, " ").slice(0, 240));
    } else {
      out.errors.push("?publicAccessBlock " + r2.status + " " + r2.body.toString("utf8").slice(0, 120));
    }
  } catch (e) { out.errors.push("?publicAccessBlock " + String(e.message || e)); }

  return out;
}


async function setBucketPublic(cfg) {
  const f = cfg.fields || {};
  const bucket = String(f.bucket || "").trim();
  const regionHost = String(f.region || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const regionId = ossRegionId(regionHost);
  const sig = ossV4Headers("PUT", "/" + bucket + "/", f.accessKeyId, f.accessKeySecret, regionId, "", { "x-oss-acl": "public-read" }, "acl");
  const r = await request("https://" + bucket + "." + regionHost + "/?acl", { method: "PUT", headers: Object.assign({}, sig.headers, { "Content-Length": 0 }) }, null);
  if (r.status >= 300) {
    const txt = r.body.toString("utf8");
    if (/BlockPublicAccess|public access/i.test(txt)) throw new Error("还是被「阻止公共访问」拦着：请到 OSS 控制台 → 该桶 → 权限控制 → 阻止公共访问 → 关闭，再试");
    throw new Error("设公共读失败 " + r.status + "：" + txt.slice(0, 240));
  }
  return true;
}







async function disablePublicBlock(cfg) {
  const f = cfg.fields || {};
  const bucket = String(f.bucket || "").trim();
  const regionHost = String(f.region || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const regionId = ossRegionId(regionHost);
  const body = '<?xml version="1.0" encoding="UTF-8"?><PublicAccessBlockConfiguration><BlockPublicAccess>false</BlockPublicAccess></PublicAccessBlockConfiguration>';
  const ctype = "application/xml";
  const sig = ossV4Headers("PUT", "/" + bucket + "/", f.accessKeyId, f.accessKeySecret, regionId, ctype, {}, "publicAccessBlock");
  const r = await request("https://" + bucket + "." + regionHost + "/?publicAccessBlock", {
    method: "PUT",
    headers: Object.assign({}, sig.headers, { "Content-Length": Buffer.byteLength(body) })
  }, Buffer.from(body, "utf8"));
  if (r.status >= 300) {
    const txt = r.body.toString("utf8");
    if (/AccessDenied|no right|Forbidden/i.test(txt)) {
      throw new Error("这个 AccessKey 没权限改「阻止公共访问」（子账号需要 oss:PutBucketPublicAccessBlock）。请你在控制台点一下关闭：OSS → 桶 → 权限控制 → 阻止公共访问 → 关闭。");
    }
    throw new Error("关闭阻止公共访问失败 " + r.status + "：" + txt.slice(0, 240));
  }
  return true;
}









async function qnCheckKeys(cfg) {
  const f0 = cfg.fields || {};
  const ak = String(f0.accessKey || "").trim();
  const sk = String(f0.secretKey || "").trim();
  const bucket = String(f0.bucket || "").trim() || "huabu-testprobe";
  const putPolicy = JSON.stringify({ scope: bucket, deadline: Math.floor(Date.now() / 1000) + 600 });
  const encodedPolicy = b64url(Buffer.from(putPolicy, "utf8"));
  const sign = b64url(hmacSha1(sk, encodedPolicy));
  const token = ak + ":" + sign + ":" + encodedPolicy;
  const boundary = "----qnprobe" + crypto.randomBytes(6).toString("hex");
  const body = Buffer.from("--" + boundary + "\r\nContent-Disposition: form-data; name=\"token\"\r\n\r\n" + token + "\r\n--" + boundary + "--\r\n", "utf8");
  const r = await request("https://upload.qiniup.com/", {
    method: "POST",
    headers: { "Content-Type": "multipart/form-data; boundary=" + boundary, "Content-Length": body.length }
  }, body);
  const txt = r.body.toString("utf8").slice(0, 200);
  const okKeys = r.status === 400 && !/bad token|BadToken/i.test(txt);
  return {
    status: r.status, body: txt,
    akFp: ak ? (ak.slice(0, 6) + "…" + ak.slice(-4)) : "(空)",
    skLen: sk.length, keysValid: okKeys,
    verdict: okKeys ? "密钥有效（上传凭证被接受，只是没带文件）" : (r.status === 401 || /bad token/i.test(txt) ? "密钥无效" : "未知：" + txt)
  };
}

async function bitifulProbe(cfg) {
  const f = cfg.fields || {};
  const bucket = String(f.bucket || "").trim();
  const ak = String(f.accessKeyId || "").trim();
  const sk = String(f.accessKeySecret || "").trim();
  const out = { bucket: bucket, ak: ak ? (ak.slice(0, 6) + "…" + ak.slice(-4)) : "(空)", akLen: ak.length, skLen: sk.length, tries: [] };
  const url = "https://api.bitiful.com/s4/data/" + encodeURIComponent(bucket) + "/usage";
  for (const [name, token] of [["accessKey 当 Token", ak], ["secretKey 当 Token", sk]]) {
    if (!token) { out.tries.push({ as: name, status: 0, note: "空值" }); continue; }
    try {
      const r = await request(url, { method: "GET", headers: { "Authorization": token } }, null);
      out.tries.push({ as: name, status: r.status, body: r.body.toString("utf8").slice(0, 160) });
    } catch (e) {
      out.tries.push({ as: name, status: -1, note: String(e.message || e) });
    }
  }
  return out;
}

module.exports = { takeBucketWarn: () => { const w = lastBucketWarn; lastBucketWarn = ""; return w; }, qnDefaultDomain, PROVIDERS, loadConfig, saveConfig, uploadBuffer, testConnection, signerOf, activeItem, cloudOn, fetchBuffer, ensureBucket, setObjectPublic, diagnoseOss, setBucketPublic, disablePublicBlock, bitifulProbe };
