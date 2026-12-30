





















'use strict';

const fs = require('fs');
const https = require('https');
const net = require('net');
const tls = require('tls');
const crypto = require('crypto');


const VIDEO_MODELS = [
  { ui: 'Speedance 2.0 Fast', label: 'Dreamina Seedance 2.0 Fast', wire: 'seedance_v2.0', maxSec: 15, minSec: 4 },
  { ui: 'Seedance 1.0', label: 'Dreamina Seedance 1.0', wire: 'ic_mini', maxSec: 15, minSec: 4 },
  { ui: 'Seedance 2.5', label: 'Dreamina Seedance 2.5', wire: 'seedance_v2.5', maxSec: 30, minSec: 4 }
];
const IMAGE_MODELS = [
  { label: 'Seedream 5.0 Pro', wire: 'Seedream 5.0 Pro' },
  { label: 'Seedream 4.5', wire: 'Seedream 4.5' }
];


function wireOf(labelOrId, kind) {
  const v = String(labelOrId || '').trim();
  const table = kind === 'image' ? IMAGE_MODELS : VIDEO_MODELS;
  
  const CANVAS_ID = {
    'seedance-2-fast': 'seedance_v2.0',
    'seedance-2-mini': 'ic_mini',
    'seedance-2-pro': 'seedance_v2.0',   
    'seedance-2.5': 'seedance_v2.5',
    'dola-seedance-2.5': 'seedance_v2.5'
  };
  if (CANVAS_ID[v]) return table.find(m => m.wire === CANVAS_ID[v]) || null;
  const hit = table.find(m => m.label === v || m.wire === v || m.ui === v);
  if (hit) return hit;
  
  if (/ic_?mini|seedance\s*1\.0/i.test(v)) return table.find(m => m.wire === 'ic_mini');
  if (/2\.5/i.test(v)) return table.find(m => m.wire === 'seedance_v2.5');
  if (/2\.0\s*fast|seedance[_\s]*v?2\.0(?!_)/i.test(v)) return table.find(m => m.wire === 'seedance_v2.0');
  return null;
}


function readSystemProxy() {
  try {
    const { execSync } = require('child_process');
    const out = execSync('reg query "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"', { encoding: 'utf8' });
    const en = /ProxyEnable\s+REG_DWORD\s+0x1/i.test(out);
    const sv = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(out);
    if (!en || !sv) return null;
    const raw = String(sv[1]).trim();
    if (/^https?=/i.test(raw)) {
      const m = /\bhttps?=([^;\s]+)/i.exec(raw) || /\bsocks=([^;\s]+)/i.exec(raw);
      if (!m) return null;
      const [h, p] = m[1].split(':');
      return { host: h, port: Number(p) || 7890 };
    }
    const [h, p] = raw.split(':');
    return { host: h, port: Number(p) || 7890 };
  } catch (e) {
    return null;
  }
}


function connectViaProxy(proxy, targetHost, targetPort) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(proxy.port, proxy.host, () => {
      sock.write('CONNECT ' + targetHost + ':' + targetPort + ' HTTP/1.1\r\nHost: ' + targetHost + ':' + targetPort + '\r\n\r\n');
    });
    let buf = Buffer.alloc(0);
    const onData = chunk => {
      buf = Buffer.concat([buf, chunk]);
      const idx = buf.indexOf('\r\n\r\n');
      if (idx < 0) return;
      sock.removeListener('data', onData);
      const head = buf.slice(0, idx).toString('utf8').split('\r\n')[0];
      if (!/^HTTP\/1\.[01] 200/.test(head)) { sock.destroy(); reject(new Error('代理拒绝：' + head)); return; }
      const rest = buf.slice(idx + 4);
      if (rest.length) { try { sock.unshift(rest); } catch (e) { } }
      const t = tls.connect({ socket: sock, servername: targetHost }, () => resolve(t));
      t.on('error', reject);
    };
    sock.on('data', onData);
    sock.on('error', reject);
    sock.setTimeout(15000, () => { sock.destroy(); reject(new Error('代理连接超时')); });
  });
}

















async function submit(opts) {
  const o = opts || {};
  const template = JSON.parse(JSON.stringify(o.template || {}));
  if (!template.chat_ability) return { ok: false, error: '模板缺少 chat_ability' };

  const kind = o.kind === 'image' ? 'image' : 'video';
  let ap = JSON.parse(template.chat_ability.ability_param || '{}');
  
  
  const inner = (ap && ap.ability_param && typeof ap.ability_param === 'object') ? ap.ability_param : ap;
  const setField = (k, v) => { inner[k] = v; };
  const getField = (k) => inner[k];
  ap = inner;
  ap.ratio = String(o.ratio || ap.ratio || '16:9');
  
  const _w = wireOf(o.model || ap.model || '', kind);
  ap.model = String((_w && _w.wire) || o.model || ap.model || '');
  if (kind === 'video') ap.duration = Number(o.duration) || Number(ap.duration) || 5;
  else delete ap.duration;
  ap.input_box_content = ap.input_box_content || {};
  ap.input_box_content.user_input_content = String(o.prompt || '');
  ap.input_box_content.reply_message_format = kind === 'image' ? '生成图片：%s' : '生成视频：%s';
  template.chat_ability.ability_type = kind === 'image' ? 3 : 17;
  const _outer = (template.chat_ability.__outerRef || null);
  template.chat_ability.ability_param = JSON.stringify(_outer ? Object.assign(_outer, { ability_param: ap }) : ap);

  
  template.option = template.option || {};
  template.option.unique_key = crypto.randomUUID();
  
  template.option.disable_sse_cache = true;
  
  template.option.need_create_conversation = true;
  template.option.conversation_init_option = { need_ack_conversation: true };
  template.option.conversation_init_ext = { model_item_key: '0', reasoning_effort: '3', mode_id: '1' };
  template.option.conversation_mode = 1;
  template.option.collect_id = '';
  if (template.client_meta) {
    delete template.client_meta.conversation_id;
    delete template.client_meta.last_section_id;
    template.client_meta.last_message_index = null;
  }
  if (template.ext) template.ext.collection_id = '';
  template.option.create_time_ms = Date.now();
  if (o.botId && template.client_meta) template.client_meta.bot_id = o.botId;

  
  const msgs = template.messages || [];
  const first = msgs[0] || {};
  first.local_message_id = crypto.randomUUID();
  const blocks = first.content_block || [];
  const tb = blocks.find(b => b.block_type === 10000);
  if (tb) {
    tb.content = tb.content || {};
    tb.content.text_block = tb.content.text_block || {};
    tb.content.text_block.text = (kind === 'image' ? '生成图片：' : '生成视频：') + String(o.prompt || '');
    tb.block_id = crypto.randomUUID();
  }

  const payload = JSON.stringify(template);
  const cookieHeader = (o.cookies || []).map(c => c.name + '=' + c.value).join('; ');
  const host = 'www.dola.com';
  const reqPath = String(o.reqPath || '/chat/completion?aid=495671&device_platform=web&doubao_device_platform=web&doubao_pc_version=3.43.0&language=zh');

  let _useProxyFlag = false;
  const doOnce = () => new Promise(async resolve => {
    let sock = null;
    let proxyTried = false, proxyErr = '';
    if (o.useProxy !== false) {
      const proxy = readSystemProxy();
      if (proxy) {
        proxyTried = true;
        for (let i = 0; i < 2 && !sock; i += 1) {
          try { sock = await connectViaProxy(proxy, host, 443); }
          catch (e) { proxyErr = String((e && e.message) || e); await new Promise(r => setTimeout(r, 1200)); }
        }
      }
    }
    const reqOpts = {
      host, path: reqPath, method: 'POST', timeout: 90000,
      headers: {
        'Host': host,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'Cookie': cookieHeader,
        'Origin': 'https://' + host,
        'Referer': 'https://' + host + '/chat',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/155.0.0.0',
        'Accept': 'text/event-stream',
        
        'Agw-Js-Conv': 'str, str',
        'x-flow-trace': '04-' + crypto.randomBytes(13).toString('hex') + '-' + crypto.randomBytes(8).toString('hex') + '-01',
        'sec-ch-ua': '"Microsoft Edge";v="155", "Chromium";v="155", "Not(A:Brand";v="24"',
        'sec-ch-ua-mobile': '?0',
        'sec-ch-ua-platform': '"Windows"',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
      }
    };
    if (sock) reqOpts.createConnection = () => sock;
    _useProxyFlag = !!sock;

    const req = https.request(reqOpts, res => {
      let all = '';
      const events = new Set();
      res.on('data', c => {
        const chunk = c.toString('utf8');
        all += chunk;
        const ms = chunk.match(/event:\s*([A-Z_]+)/g) || [];
        ms.forEach(x => events.add(x.replace(/event:\s*/, '')));
      });
      res.on('end', () => {
        resolve({ ok: res.statusCode === 200, status: res.statusCode, events: [...events], text: all, raw: all });
      });
    });
    req.on('error', e => resolve({ ok: false, error: e.message, raw: '' }));
    req.on('timeout', () => req.destroy(new Error('超时')));
    req.write(payload);
    req.end();
  });

  
  let last = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    last = await doOnce();
    const text = String(last.text || last.raw || '');
    if (!/710022002/.test(text)) break;
    if (attempt < 2) await new Promise(r => setTimeout(r, 8000 * (attempt + 1)));
  }
  const text = String(last.text || '');
  if (/710022002/.test(text)) return { ok: false, error: 'dola 命中频率限制（710022002），已退避重试 3 次仍失败', raw: text };
  if (/710020202/.test(text)) return { ok: false, error: 'dola 参数被拒（710020202）：新建对话字段不全，请用已有工作对话', raw: text };
  if (/710022003/.test(text)) return { ok: false, error: 'dola 判定地区不可用（710022003）：请打开代理后再提交', raw: text };

  const started = /本次使用|预计等待|正在生成|video_generation|image_to_video|text_to_video/.test(text);
  return {
    ok: true,
    status: last.status,
    events: last.events,
    started,
    raw: text,
    model: ap.model,
    ratio: ap.ratio,
    duration: ap.duration
  };
}

module.exports = { submit, submitInPage, wireOf, VIDEO_MODELS, IMAGE_MODELS, readSystemProxy };
















async function submitInPage(pageEval, tpl, reqPath, kind, model, ratio, duration, prompt, waitMs) {
  const o = { kind: kind === 'image' ? 'image' : 'video' };
  const template = JSON.parse(JSON.stringify(tpl || {}));
  let ap = JSON.parse(template.chat_ability.ability_param || '{}');
  const nested = !!(ap && ap.ability_param && typeof ap.ability_param === 'object');
  const inner = nested ? ap.ability_param : ap;
  const w = wireOf(model || '', o.kind);
  inner.model = (w && w.wire) || String(model || '');
  inner.ratio = String(ratio || '16:9');
  if (o.kind === 'video') inner.duration = Number(duration) || 5; else delete inner.duration;
  inner.input_box_content = { user_input_content: String(prompt || ''), reply_message_format: o.kind === 'image' ? '生成图片：%s' : '生成视频：%s' };
  template.chat_ability.ability_type = o.kind === 'image' ? 3 : 17;
  template.chat_ability.ability_param = JSON.stringify(nested ? Object.assign(ap, { ability_param: inner }) : inner);
  template.option = template.option || {};
  template.option.unique_key = crypto.randomUUID();
  template.option.create_time_ms = Date.now();
  template.option.disable_sse_cache = true;
  
  template.option.need_create_conversation = true;
  template.option.conversation_init_option = { need_ack_conversation: true };
  template.option.conversation_init_ext = { model_item_key: '0', reasoning_effort: '3', mode_id: '1' };
  template.option.conversation_mode = 1;
  template.option.collect_id = '';
  if (template.client_meta) {
    delete template.client_meta.conversation_id;
    delete template.client_meta.last_section_id;
    template.client_meta.last_message_index = null;
  }
  if (template.ext) template.ext.collection_id = '';
  const msgs = template.messages || [];
  if (msgs[0]) {
    msgs[0].local_message_id = crypto.randomUUID();
    const tb = (msgs[0].content_block || []).find(b => b.block_type === 10000);
    if (tb) {
      tb.content = tb.content || {};
      tb.content.text_block = tb.content.text_block || {};
      tb.content.text_block.text = (o.kind === 'image' ? '生成图片：' : '生成视频：') + String(prompt || '');
      tb.block_id = crypto.randomUUID();
    }
  }

  const payloadJson = JSON.stringify(template);
  const urlJson = JSON.stringify(String(reqPath || '/chat/completion?aid=495671&device_platform=web'));
  const limit = Number(waitMs) || 25000;

  const code = [
    '(async () => {',
    '  const body = ' + payloadJson + ';',
    '  const url = ' + urlJson + ';',
    '  const ctl = new AbortController();',
    '  const timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, ' + limit + ');',
    '  try {',
    '    const res = await fetch(url, { method: \'POST\', credentials: \'include\', signal: ctl.signal,',
    '      headers: { \'Content-Type\': \'application/json\', \'Accept\': \'text/event-stream\' },',
    '      body: JSON.stringify(body) });',
    '    const reader = res.body && res.body.getReader ? res.body.getReader() : null;',
    '    let text = \'\';',
    '    if (reader) {',
    '      const dec = new TextDecoder();',
    '      while (text.length < 200000) {',
    '        const r = await reader.read();',
    '        if (r.done) break;',
    '        text += dec.decode(r.value, { stream: true });',
    '        if (/本次使用|预计等待|正在生成|video_generation|image_to_video|text_to_video/.test(text)) break;',
    '        if (/error_code/.test(text)) break;',
    '      }',
    '      try { await reader.cancel(); } catch (e) {}',
    '    } else { text = await res.text(); }',
    '    return JSON.stringify({ status: res.status, text: text.slice(0, 120000) });',
    '  } catch (e) {',
    '    return JSON.stringify({ status: 0, error: String(e && e.message || e), text: \'\' });',
    '  } finally { clearTimeout(timer); }',
    '})()'
  ].join('\n');

  const raw = await pageEval(code);
  let got = null;
  try { got = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { got = { status: 0, error: '页面返回无法解析', text: String(raw) }; }
  const text = String((got && got.text) || '');
  const started = /本次使用|预计等待|正在生成|video_generation|image_to_video|text_to_video/.test(text);
  return {
    ok: !!(got && got.status >= 200 && got.status < 300),
    status: got && got.status,
    text,
    started,
    model: inner.model,
    ratio: inner.ratio,
    duration: inner.duration,
    error: (got && got.error) || (/'error_code\':(\d+)/.test(text.replace(/"/g, '\'')) ? '服务端报错：' + text.slice(0, 160) : '')
  };
}
