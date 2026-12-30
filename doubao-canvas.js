/* PROBE_ALIVE：临时探针，用来确认这个文件到底有没有被主进程 require */
try {
  require('node:fs').writeFileSync(require('node:path').join(process.cwd(), 'data', 'PROBE-doubao-canvas-loaded.txt'),
    'loaded at ' + new Date().toLocaleString('zh-CN') + ' pid=' + process.pid, 'utf8');
} catch (e) { }
/* 云画布链路的独立日志（main.js 带 NO_LOG_V35 不写日志，这里自己记一份） */
/* ★ 2026-11-13：这版 main.js 带 NO_LOG_V35（不写任何日志），排查全靠摸黑。
   这里给云画布链路单独开一个日志文件：data\logs\canvas-runtime.log
   只记关键节点（提交参数 / 版本号刷新 / 提交结果），一行一条。 */
function cvLog(msg) {
  /* LOG_OFF_CV（用户要求）：默认不写日志 */
  if (String(process.env.HUABU_LOG || '') !== '1') return;
  try {
    const _fs = require('node:fs');
    const _path = require('node:path');
    const _dir = _path.join(process.cwd(), 'data', 'logs');
    try { _fs.mkdirSync(_dir, { recursive: true }); } catch (e0) { }
    const d = new Date();
    const p2 = n => (n < 10 ? '0' : '') + n;
    const stamp = d.getFullYear() + '/' + p2(d.getMonth() + 1) + '/' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
    _fs.appendFileSync(_path.join(_dir, 'canvas-runtime.log'), '[' + stamp + '] ' + String(msg) + '\r\n', 'utf8');
  } catch (e) { }
}

'use strict';

/* ══════════════════════════════════════════════════════════════════════════
 * CAPTURE_DUMP（2026-11-12）：抓包 dump 到文件，用来对比「软件提交」和
 * 「页面上手动点重试」这两次请求到底差在哪。
 * 写 <userData>\logs\canvas-capture.log（= data\logs\canvas-capture.log），
 * 一行一条，带时间戳和来源标记。排查完把 CAPTURE_ON 改成 false 就关掉。
 * ══════════════════════════════════════════════════════════════════════════ */
/* CAPTURE_FIX_PATH (2026-11-12)：原来的 captureDump 拿 app.getPath('userData')，
   在 doubao-canvas.js 里 require electron 有时抛错 → 被 catch 吞掉 → 文件根本写不出来。
   现在改成三级兜底 + 每次失败都往 media.log 报一行，不再静默。 */
const CAPTURE_ON = true;
let __capDir = null;
function captureDir() {
  if (__capDir) return __capDir;
  const fsm = require('node:fs');
  const pathm = require('node:path');
  const tries = [];
  try { tries.push(pathm.join(require('electron').app.getPath('userData'), 'logs')); } catch (e1) { }
  tries.push(pathm.join(process.cwd(), 'data', 'logs'));
  try { tries.push(pathm.join(pathm.dirname(process.execPath), 'data', 'logs')); } catch (e2) { }
  for (const d of tries) {
    try { fsm.mkdirSync(d, { recursive: true }); __capDir = d; return d; } catch (e3) { }
  }
  __capDir = tries[tries.length - 1] || process.cwd();
  return __capDir;
}
function captureDump(tag, obj) {
  if (!CAPTURE_ON) return;
  try {
    const fsm = require('node:fs');
    const pathm = require('node:path');
    const dir = captureDir();
    const line = '[' + new Date().toLocaleString('zh-CN') + '] [' + tag + '] '
      + (typeof obj === 'string' ? obj : JSON.stringify(obj)) + String.fromCharCode(13, 10);
    fsm.appendFileSync(pathm.join(dir, 'canvas-capture.log'), line, 'utf8');
  } catch (e) {
    try { console.log('[capture] 写抓包失败：' + String((e && e.message) || e)); } catch (e2) { }
  }
}






















const HOOK = `(() => {
  if (window.__huabuCanvasHook) return 'already';
  window.__huabuCanvasLast = null;
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.indexOf('canvas_workspace') >= 0) {
        const q = url.split('?')[1] || '';
        const body = init && init.body ? String(init.body) : '';
        let parsed = null;
        try { parsed = JSON.parse(body); } catch (e) { parsed = null; }
        window.__huabuCanvasLast = {
          url: url, query: q, at: Date.now(),
          workspaceId: parsed && parsed.req ? (parsed.req.canvas_workspace_id || '') : '',
          version: parsed && parsed.req ? parsed.req.workspace_version : '',
          itemId: parsed && parsed.req && parsed.req.actions && parsed.req.actions[0]
            ? (parsed.req.actions[0].target_item ? parsed.req.actions[0].target_item.id : '') : ''
        };
      }
    } catch (e) { }
    return origFetch.apply(this, arguments);
  };
  window.__huabuCanvasHook = true;
  return 'ok';
})()`;


async function install(ctx) {
  return ctx.ev(HOOK);
}


async function hasPanel(ctx) {
  return (await ctx.ev('!!document.querySelector(".react-flow")')) === true;
}


async function newWorkChat(ctx, opts) {
  const o = opts || {};
  const before = await ctx.ev('(location.href.match(/chat\\/([0-9]+)/)||[])[1] || ""');
  
  if (!String(before)) return { ok: true, convId: '', before: '', fresh: true, alreadyFresh: true };
  const btn = await ctx.ev(`(() => {
    const el = Array.from(document.querySelectorAll('div,button,a')).find(e => {
      const t = (e.innerText || '').replace(/\\s+/g, '');
      const b = e.getBoundingClientRect();
      return t.indexOf('新工作任务') === 0 && b.width > 100 && b.x < 300;
    });
    if (!el) return '';
    const b = el.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });
  })()`);
  if (!btn) return { ok: false, reason: '找不到「新工作任务」' };
  const p = JSON.parse(btn);
  await ctx.click(p.x, p.y);

  const t0 = Date.now();
  while (Date.now() - t0 < (o.timeoutMs || 20000)) {
    await new Promise(r => setTimeout(r, 800));
    const now = await ctx.ev('(location.href.match(/chat\\/([0-9]+)/)||[])[1] || ""');
    if (String(now) !== String(before)) {
      return { ok: true, convId: String(now), before: String(before), fresh: true };
    }
  }
  return { ok: false, reason: '点了新工作任务但对话 id 没变（还在 ' + before + '）', convId: String(before) };
}


async function ensureNewCanvas(ctx, opts) {
  const chat = await newWorkChat(ctx, opts);
  if (!chat.ok) return chat;

  
  const mode = await ctx.ev(`(() => {
    const el = Array.from(document.querySelectorAll('div,button')).find(e => {
      const t = (e.innerText || '').replace(/\\s+/g, '');
      const b = e.getBoundingClientRect();
      return t === '云电脑' && b.width > 40 && b.width < 160 && b.y > 700;
    });
    if (!el) return '';
    const b = el.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });
  })()`);
  if (mode) {
    const m = JSON.parse(mode);
    await ctx.click(m.x, m.y);
    await new Promise(r => setTimeout(r, 1200));
  }

  const opened = await openPanel(ctx, opts);
  if (!opened.ok) return { ok: false, reason: opened.reason, convId: chat.convId };

  const fs1 = await enterFullscreen(ctx);
  return { ok: true, convId: chat.convId, before: chat.before, fullscreen: fs1 };
}


async function openPanel(ctx, opts) {
  const o = opts || {};
  if (await hasPanel(ctx)) return { ok: true, already: true };

  const findRow = `(() => {
    const out = [];
    document.querySelectorAll('div,li,button').forEach(el => {
      const t = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      if (!t.startsWith('创建画布')) return;
      const b = el.getBoundingClientRect();
      if (b.width < 150 || b.height < 24 || b.height > 70 || b.y < 80) return;
      out.push({ rect: [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)] });
    });
    out.sort((a, b2) => (a.rect[2] * a.rect[3]) - (b2.rect[2] * b2.rect[3]));
    return out.length ? JSON.stringify(out[0].rect) : '';
  })()`;

  const waitRow = async (ms) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const r = await ctx.ev(findRow);
      if (r) return JSON.parse(r);
      await new Promise(x => setTimeout(x, 500));
    }
    return null;
  };

  
  let row = await waitRow(1200);

  
  if (!row) {
    const skillBtn = await ctx.ev(`(() => {
      const el = Array.from(document.querySelectorAll('div,button')).find(e => {
        const t = (e.innerText || '').replace(/\\s+/g, '');
        const b = e.getBoundingClientRect();
        return t === '技能' && b.y > 690 && b.width > 30 && b.width < 160;
      });
      if (!el) return '';
      const b = el.getBoundingClientRect();
      return JSON.stringify({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });
    })()`);
    if (!skillBtn) return { ok: false, reason: '找不到「技能」按钮' };
    const p = JSON.parse(skillBtn);
    await ctx.click(p.x, p.y);
    row = await waitRow(6000);
  }
  if (!row) return { ok: false, reason: '技能面板里没有「创建画布」' };

  await ctx.click(row[0] + Math.round(row[2] / 2), row[1] + Math.round(row[3] / 2));

  const t0 = Date.now();
  while (Date.now() - t0 < (o.timeoutMs || 30000)) {
    await new Promise(r => setTimeout(r, 1000));
    if (await hasPanel(ctx)) return { ok: true };
  }
  return { ok: false, reason: '画布 30 秒没加载出来' };
}


async function enterFullscreen(ctx) {
  const pos = await ctx.ev(`(() => {
    const el = document.querySelector('[aria-label="全屏查看"]');
    if (!el) return '';
    const b = el.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });
  })()`);
  if (!pos) return { ok: false, reason: '找不到「全屏查看」按钮' };
  const p = JSON.parse(pos);
  await ctx.click(p.x, p.y);
  const t0 = Date.now();
  while (Date.now() - t0 < 8000) {
    await new Promise(r => setTimeout(r, 500));
    const w = await ctx.ev('(document.querySelector(".react-flow")||{getBoundingClientRect:()=>({width:0})}).getBoundingClientRect().width');
    if (Number(w) > 1000) return { ok: true, width: Number(w) };
  }
  return { ok: true, width: 0, note: '没确认到全屏宽度变宽' };
}


async function addNode(ctx, kind) {
  const label = kind === 'image' ? '图片生成' : '视频生成';
  const idsBefore = await ctx.ev('JSON.stringify(Array.from(document.querySelectorAll(".react-flow__node")).map(n=>n.getAttribute("data-id")))');
  let before = [];
  try { before = JSON.parse(idsBefore || '[]'); } catch (e) { before = []; }

  const pos = await ctx.ev(`(() => {
    const els = Array.from(document.querySelectorAll('[aria-label="${label}"]'));
    const el = els[els.length - 1];
    if (!el) return '';
    const b = el.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) });
  })()`);
  if (!pos) return { ok: false, reason: '找不到「' + label + '」按钮' };
  const p = JSON.parse(pos);
  await ctx.click(p.x, p.y);

  for (let i = 0; i < 24; i += 1) {
    await new Promise(r => setTimeout(r, 400));
    const idsNow = await ctx.ev('JSON.stringify(Array.from(document.querySelectorAll(".react-flow__node")).map(n=>n.getAttribute("data-id")))');
    let now = [];
    try { now = JSON.parse(idsNow || '[]'); } catch (e) { now = []; }
    const fresh = now.filter(id => id && before.indexOf(id) < 0);
    if (fresh.length) return { ok: true, itemId: fresh[fresh.length - 1], all: now };
  }
  return { ok: false, reason: '点了「' + label + '」但画布上没有新节点' };
}


async function setPrompt(ctx, text) {
  const focused = await ctx.ev(`(() => {
    const all = Array.from(document.querySelectorAll('.tiptap'));
    const eds = all.filter(e => {
      const ph = (e.querySelector('p') || {}).getAttribute ? (e.querySelector('p').getAttribute('data-placeholder') || '') : '';
      return /描述你想生成/.test(ph);
    });
    const list = eds.length ? eds : all.filter(e => e.getBoundingClientRect().x > 600);
    if (!list.length) return 'no-editor';
    const eds2 = list;
    const e = eds2[0];
    e.focus();
    const sel = getSelection();
    const r = document.createRange();
    r.selectNodeContents(e);
    sel.removeAllRanges();
    sel.addRange(r);
    document.execCommand('delete');
    const p = e.querySelector('p') || e;
    p.textContent = ${JSON.stringify(text)};
    e.dispatchEvent(new InputEvent('input', { bubbles: true }));
    return (e.innerText || '').trim();
  })()`);
  return { ok: focused === String(text).trim(), got: focused };
}



const state = { req: null };
function noteRequest(url, bodyText) {
  try {
    const body = typeof bodyText === 'string' ? JSON.parse(bodyText) : bodyText;
    const q = String(url).split('?')[1] || '';
    /* CAPTURE_DUMP：把页面钩子抓到的**完整请求**dump 出来（这就是豆包自己发的） */
    try {
      captureDump('页面钩子抓到', {
        url: String(url),
        query: q,
        reqKeys: body && body.req ? Object.keys(body.req) : null,
        workspace_version: body && body.req ? body.req.workspace_version : undefined,
        actions: body && body.req && body.req.actions ? body.req.actions : null,
        body: body
      });
    } catch (eCap) { }
    state.req = {
      url: String(url), query: q,
      workspaceId: body && body.req ? (body.req.canvas_workspace_id || '') : '',
      version: body && body.req ? body.req.workspace_version : '',
      itemId: body && body.req && body.req.actions && body.req.actions[0] && body.req.actions[0].target_item ? body.req.actions[0].target_item.id : '',
      bidingItem: body && body.req && body.req.actions && body.req.actions[0] ? (body.req.actions[0].target_item || null) : null,
      at: Date.now()
    };
    return state.req;
  } catch (e) { return null; }
}

async function submitProtocol(ctx, opts) {
  const o = opts || {};
  let last = state.req;
  if (!last || (Date.now() - Number(last.at || 0)) > 10 * 60000) {
    const info = await ctx.ev('JSON.stringify(window.__huabuCanvasLast || null)');
    if (info && info !== 'null') { try { last = JSON.parse(info); } catch (e) { } }
  }
  if (!last) return { ok: false, reason: '没记录到画布请求（需要先用 noteRequest 喂一次真实请求，或页面钩子抓到）' };
  const node = o.itemId || last.itemId;
  if (!node) return { ok: false, reason: '没有节点 id' };
  const wsId = last.workspaceId || o.workspaceId || '';
  const query = last.query || '';
  const host = String(last.url || '').split('/creativity')[0] || 'https://www.doubao.com';
  const convId = await ctx.ev('(location.href.match(/chat\\/([0-9]+)/)||[])[1] || ""');
  const uuid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
  const isImage = o.kind === 'image';
  const operation = isImage
    ? {
        canvas_type: 50,
        generate_type: 2,
        prompt: String(o.prompt || ''),
        use_model: o.model || 'seedream_4.5',
        image_param: { ratio: o.ratio || '1:1' }
      }
    : {
        canvas_type: 50,
        generate_type: 1,
        prompt: String(o.prompt || ''),
        use_model: o.model || 'seedance_v2.0_mini',
        video_param: { duration: Number(o.duration) || 10, ratio: o.ratio || 'auto' }
      };

  const payload = {
    req: {
      canvas_workspace_id: wsId,
      /* CLEAN_ITEM_FIELDS（2026-11-14，抓页面成功链路 #97 得出结论）：
         页面 tool/exec 的 biding_item **不带 created_at / updated_at / source_item_version 之外的时间字段**，
         实际只有：id, type, title, transform, status, version, created_by, ext, asset（+ source_item_version）
         我们把 doc/get 读到的整个 item 塞进去，会多带 created_at/updated_at → 服务端可能因此不接受。 */
      biding_item: (function (_it) {
        if (!_it) return (o.bidingItem || (last && last.bidingItem) || null);
        return {
          id: _it.id,
          type: _it.type,
          title: _it.title,
          /* TRANSFORM_FULL（2026-11-14）：doc/get 返回的 transform 只有 4 个字段
             {x,y,width,height}，但页面 tool/exec 发的是完整 8 个
             {x,y,width,height,rotation,z_index,flip_horizontal,flip_vertical}。
             缺字段服务端可能就认不出这个节点。这里按页面格式补全。 */
          transform: (function (_tr) {
            const _t2 = _tr || {};
            return {
              x: Number(_t2.x) || 0,
              y: Number(_t2.y) || 0,
              width: Number(_t2.width) || 2048,
              height: Number(_t2.height) || 2048,
              rotation: Number(_t2.rotation) || 0,
              z_index: (_t2.z_index === undefined || _t2.z_index === null) ? 1 : Number(_t2.z_index),
              flip_horizontal: !!_t2.flip_horizontal,
              flip_vertical: !!_t2.flip_vertical
            };
          })(_it.transform),
          status: _it.status,
          version: _it.version,
          created_by: _it.created_by,
          ext: _it.ext || {},
          /* asset 也按页面格式补全：页面是 type:2 / status:0 / video_info:{} */
          asset: (function (_a) {
            const _a2 = _a || {};
            return {
              asset_key: String(_a2.asset_key || ''),
              asset_short_url: String(_a2.asset_short_url || ''),
              type: Number(_a2.type) || (isImage ? 1 : 2),
              ext: _a2.ext || {},
              status: (_a2.status === undefined || _a2.status === null) ? 0 : Number(_a2.status),
              video_info: _a2.video_info || {}
            };
          })(_it.asset)
        };
      })(o.bidingItem || (last && last.bidingItem) || null) || (last && last.bidingItem) || {
        id: node, type: isImage ? 101 : 102, title: isImage ? '图片' : '视频',
        /* ZINDEX_ALIGN：豆包网页自己是 z_index:0（我们原来写 1） */
        transform: { x: Number(o.x) || 0, y: Number(o.y) || 0, width: 2048, height: 2048, rotation: 0, z_index: 0, flip_horizontal: false, flip_vertical: false },
        status: 1, version: 1, created_by: 2, ext: {},
        asset: { asset_key: '', asset_short_url: '', type: isImage ? 1 : 2, ext: {}, status: 0, video_info: {} }
      },
      execute_request: {
        request_id: (isImage ? 'canvas-image:' : 'canvas-video:') + node + ':' + uuid,
        operation,
        canvas_context: {
          conversation_id: convId,
          trigger_scene: isImage ? 'infinite_canvas_image_generator' : 'infinite_canvas_video_generator'
        }
      },
      /* CALLBACK_ARGS_FIX（2026-11-13，真机抓包对比 · 关键修复）：
         豆包网页自己点「重试」时发的完整 body 是：
           "callback_args": "9ba31a6b-f830-4807-951e-1f14a7224376",
           "workspace_version": "2"                      ← 字符串
         而我们这两个字段被 NO_STALE_VERSION 整段省掉了 → 服务端回 code=0
         但 creation_task_id="0"（不建任务），6 秒后 asset.status=3「生成失败，请重试」。
         现在：callback_args 用新 uuid，workspace_version 用提交前刚刷新的那个（转字符串）。 */
      callback_args: (function () {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
          const r = Math.random() * 16 | 0;
          return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
      })(),
      workspace_version: String(typeof _freshVer !== 'undefined' ? _freshVer : (o.workspaceVersion || 0))
    }
  };
  /* CAPTURE_DUMP：把我们**要发给豆包的** payload 也 dump 出来，和上面那条对比 */
  const url = host + '/creativity/canvas_workspace/tool/exec?' + query;
  try { captureDump('软件提交(tool/exec)', { url: url, payload: body }); } catch (eCap2) { }
  /* FULL_HEADERS（2026-11-13，用户坚持「协议就是页面协议，绝对有差异」）：
     之前只对比了 body，**query 和 headers 从来没对过**。页面真实请求头里有：
       Agw-Js-Conv: str            ← 豆包网关标记「请求体当字符串处理」
       Accept: application/json, text/plain（任意 MIME）
       x-flow-trace: 04-xxx-xxx-01
       sec-ch-ua / sec-ch-ua-mobile / sec-ch-ua-platform / Referer / User-Agent
     我们原来只发了 content-type —— 少了 Agw-Js-Conv 时网关可能把 body 二次解析，
     字段就丢了。这里按页面原样补齐（x-flow-trace 现造一个同格式的）。 */
  /* NO_FLOW_TRACE（2026-11-14，抓包对比）：页面 tool/exec 的请求头里**没有** x-flow-trace，
     这是我们自己随机现造的。服务端如果校验它是否自己下发，随机值就会被识别为伪造请求。
     所以整个不发。 */
  const _trace = (function () {
    function hex(n) { let s2 = ''; for (let i = 0; i < n; i++) s2 += '0123456789abcdef'[Math.floor(Math.random() * 16)]; return s2; }
    return '04-' + hex(32) + '-' + hex(16) + '-01';
  })();
  /* REFERER_IS_BROWSER_OWNED（2026-11-14，CDP 真机证实）：Referer 属于 Chromium
     禁止网页脚本伪造的请求头。此前 xhr.setRequestHeader('referer', ...) 看起来写了，
     但抓包仍是旧页面 URL；它只能由当前 document 自然生成。
     上层 NAV_ONLY 模式会在提交前导航到本次 canvas conversation 并作 fail-closed 断言。 */
  /* SUBMIT_FULL_DUMP：query + headers + body 三样全部落盘，供和页面逐项对比。
     ⚠️ 变量名是 body，不是 payload —— 之前写成 payload 直接 ReferenceError，
     被 catch 吞掉，所以 query 一直打不出来。 */
  try {
    if (String(process.env.HUABU_BODY_DUMP || '') === '1' || String(process.env.HUABU_DRY || '') === '1') {
      cvLog('===== 提交 query ===== ' + String(url.split('?')[1] || ''));
      cvLog('===== 提交 header-trace ===== ' + _trace);
      cvLog('===== 提交 header-referer ===== 浏览器按当前页面自动生成（JS 不可覆盖）');
      cvLog('===== 提交 body ===== ' + JSON.stringify(body));
      cvLog('===== body 长度 = ' + JSON.stringify(body).length + ' =====');
    }
  } catch (eQF) { cvLog('dump 出错：' + ((eQF && eQF.message) || eQF)); }

  /* USE_XHR_SEND（2026-11-14，抓包实证 rtype 差异）：
     **页面的 tool/exec 是 XHR（rtype=XHR），我们一直用 fetch（rtype=Fetch）。**
     网关/风控很可能按请求类型区分 —— 这就是「协议提交绕过前端」的具体差别。
     改成和页面完全一样的 XMLHttpRequest 发送。 */
  const res = await ctx.ev(`(function () {
    return new Promise(function (resolve) {
      try {
        var xhr = new XMLHttpRequest();
        xhr.open("POST", ${JSON.stringify(url)}, true);
        xhr.withCredentials = true;
        xhr.setRequestHeader("content-type", "application/json");
        xhr.setRequestHeader("accept", "application/json, text/plain, */*");
        xhr.setRequestHeader("agw-js-conv", "str");
        xhr.onload = function () { resolve(JSON.stringify({ status: xhr.status, body: xhr.responseText })); };
        xhr.onerror = function () { resolve(JSON.stringify({ status: 0, body: "ERR:xhr" })); };
        xhr.send(${JSON.stringify(JSON.stringify(payload))});
      } catch (e) { resolve(JSON.stringify({ status: 0, body: "ERR:" + e.message })); }
    });
  })()`);
  let parsed = { status: 0, body: '' };
  try { parsed = JSON.parse(res); } catch (e) { }
  /* RAW_RESP_LOG（2026-11-13）：把 tool/exec 的原始响应完整落盘。
     页面成功那次的响应里有 task_snapshot / asset.status:1 / workspace_version 推进，
     我们以前只看 code，等于没看返回内容。 */
  try {
    if (/tool\/exec/.test(String(path))) {
      /* 完整落盘，不截断 */
      const _fs = require('fs');
      const _dir = 'D:/豆包无限画布工具/data/logs';
      try { _fs.mkdirSync(_dir, { recursive: true }); } catch (e) { }
      const _fn = _dir + '/tool-exec-resp-' + Date.now() + '.json';
      _fs.writeFileSync(_fn, String(parsed.body || ''), 'utf8');
      cvLog('tool/exec 响应已完整落盘：' + _fn + '（' + String(parsed.body || '').length + ' 字节）');
      cvLog('===== tool/exec 响应全文 ===== ' + String(parsed.body || ''));
    }
  } catch (eRR) { }

  return { ok: parsed.status === 200 && parsed.code === 0, status: parsed.status, code: parsed.code, msg: parsed.msg || '', raw: String(parsed.body || '').slice(0, 160) };
}


async function readNode(ctx, itemId) {
  const r = await ctx.ev(`(() => {
    const nodes = Array.from(document.querySelectorAll('.react-flow__node'));
    const target = ${JSON.stringify(itemId || '')}
      ? nodes.find(n => (n.getAttribute('data-id') || '').indexOf(${JSON.stringify(itemId || '')}) >= 0)
      : nodes[nodes.length - 1];
    if (!target) return JSON.stringify({ found: false });
    const txt = (target.innerText || '').replace(/\\s+/g, ' ').trim();
    const v = target.querySelector('video');
    const img = target.querySelector('img');
    return JSON.stringify({
      found: true,
      progress: (txt.match(/([0-9]{1,3})%/) || [])[1] || '',
      text: txt.slice(0, 80),
      video: v ? (v.currentSrc || v.src || '') : '',
      image: img ? (img.currentSrc || img.src || '') : ''
    });
  })()`);
  try { return JSON.parse(r); } catch (e) { return { found: false }; }
}







let TPL = null;
function templates() {
  if (TPL) return TPL;
  try { TPL = JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, 'canvas-templates.json'), 'utf8')); } catch (e) { TPL = {}; }
  return TPL;
}


/* LIVE_QUERY（2026-11-13，抓包对比发现）：模板里的 query 参数是**写死的旧值** ——
     device_id / web_id / tea_uuid / pc_version / web_tab_id 全都是上一个设备/上一次会话的，
     和页面现在发出去的完全对不上。这些参数服务端是会看的（尤其 device_id + web_id 是设备身份），
     旧值等于「拿别人设备的身份证去提交」。
   做法：每次请求前，先从页面自己的 resource 记录里捞一条同类请求的真实 query，
         用它的值覆盖模板里同名的参数；捞不到就用模板原值（不影响老环境）。 */
/* LIVE_QUERY_KILLSWITCH（2026-11-13，用户提示「之前所有账号都能成，是逻辑搞错了」）：
   怀疑 liveQuery 就是回归点 —— 它把模板里固定的 device_id / web_id / tea_uuid / web_tab_id
   全换成页面实时值，其中 web_tab_id 还是我们随机生成的 uuid。
   设 HUABU_NO_LIVE=1 即完全跳过覆盖，直接用模板原值（= 之前能跑通的那份）。 */
async function liveQuery(ctx, templateQuery) {
  if (String(process.env.HUABU_NO_LIVE || '') === '1') {
    return String(templateQuery || '');
  }
  return liveQueryImpl(ctx, templateQuery);
}

async function liveQueryImpl(ctx, templateQuery) {
  /* 直接从页面 localStorage 读 —— 不依赖「页面已经发过同类请求」。
     desktop_device_id          设备 ID（服务端认得）
     __tea_cache_tokens_497858  豆包主站的 web_id / user_unique_id
     __tea_cache_tokens_2018    字节跳动通用的那个 web_id
     取不到再退回 performance 里最近一条真实请求的 query。 */
  let live = '';
  try {
    live = await ctx.ev(`(function(){
      try {
        var dev = localStorage.getItem('desktop_device_id') || '';
        var wid = '', uid = '';
        try {
          var t1 = JSON.parse(localStorage.getItem('__tea_cache_tokens_497858') || '{}');
          wid = String(t1.web_id || '');
          uid = String(t1.user_unique_id || '');
        } catch (e1) { }
        if (!wid) {
          try {
            var t2 = JSON.parse(localStorage.getItem('__tea_cache_tokens_2018') || '{}');
            if (!wid) wid = String(t2.web_id || '');
          } catch (e2) { }
        }
        var parts = [];
        if (dev) parts.push('device_id=' + dev);
        if (wid) { parts.push('web_id=' + wid); parts.push('tea_uuid=' + wid); }
        // web_tab_id 每个标签页唯一：页面自己发请求时用的是一个 uuid，这里没有可读来源就生成一个稳定的
        try {
          var tab = sessionStorage.getItem('__hb_web_tab_id') || '';
          if (!tab) {
            tab = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
              var r = Math.random() * 16 | 0;
              return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
            });
            sessionStorage.setItem('__hb_web_tab_id', tab);
          }
          parts.push('web_tab_id=' + tab);
        } catch (e3) { }
        if (parts.length) return parts.join('&');
        // 兜底：从最近的真实请求里捞
        var ents = performance.getEntriesByType('resource') || [];
        for (var i = ents.length - 1; i >= 0; i--) {
          var n = String(ents[i].name || '');
          if (/canvas_workspace|chat\\/completion/.test(n)) {
            var q = n.split('?')[1] || '';
            if (q && q.indexOf('device_id=') >= 0) return q;
          }
        }
        return '';
      } catch (e) { return ''; }
    })()`);
  } catch (e) { live = ''; }

  const tpl = String(templateQuery || '');
  if (!live || String(live).indexOf('device_id=') < 0) return tpl;

  // 真实 query → map
  const liveMap = {};
  String(live).split('&').forEach(pair => {
    const i = pair.indexOf('=');
    if (i < 0) return;
    liveMap[pair.slice(0, i)] = pair.slice(i + 1);
  });

  // 用真实值覆盖模板里同名参数
  const out = [];
  const used = {};
  tpl.split('&').forEach(pair => {
    const i = pair.indexOf('=');
    const k = i < 0 ? pair : pair.slice(0, i);
    if (!k) return;
    if (liveMap[k] !== undefined) { out.push(k + '=' + liveMap[k]); used[k] = 1; }
    else out.push(pair);
  });

  // 模板里没有、但真实请求有的关键参数（比如 web_tab_id）也补上
  ['device_id', 'web_id', 'tea_uuid', 'web_tab_id', 'pc_version', 'doubao_pc_version', 'web_platform', 'region', 'sys_region'].forEach(k => {
    if (!used[k] && liveMap[k] !== undefined && liveMap[k] !== '') out.push(k + '=' + liveMap[k]);
  });

  return out.join('&');
}

/* POST_REAL（2026-11-13，用户「抓不全」提醒后定位到的真问题）：
   之前把 agw-js-conv / accept / x-flow-trace / referer 那套 headers 和响应落盘
   全都加到了另一个没被调用的函数里（L473 附近），**真正生效的是这个 post()** ——
   它只发了 content-type。也就是说 headers 补齐这件事从来没生效过。
   这里一次性把「页面真实 headers + 完整响应落盘」都补到这个函数里。 */
async function post(ctx, path, body) {
  const t = templates()[path];
  if (!t) return { ok: false, reason: '没有模板 ' + path };
  const _lq = await liveQuery(ctx, t.query);
  if (_lq !== t.query) { try { cvLog('query 用了页面实时值（' + path + '）'); } catch (e) { } }
  const url = 'https://www.doubao.com/creativity/canvas_workspace/' + path + '?' + _lq;

  /* 页面真实请求头（全量抓包得到）：
       Accept: application/json, text/plain, (任何 MIME)
       Agw-Js-Conv: str
       Content-Type: application/json
       Referer: https://www.doubao.com/chat/<conversation_id>
       x-flow-trace: 04-<32hex>-<16hex>-01                                  */
  const _trace = (function () {
    function hex(n) { let x = ''; for (let i = 0; i < n; i++) x += '0123456789abcdef'[Math.floor(Math.random() * 16)]; return x; }
    return '04-' + hex(32) + '-' + hex(16) + '-01';
  })();
  const _convId = (body && body.req && body.req.canvas_context && body.req.canvas_context.conversation_id) || '';
  const _referer = 'https://www.doubao.com/chat/' + String(_convId);

  /* POST_USE_XHR（2026-11-14，抓包实证）：**真正生效的 post() 之前一直是 fetch**，
     而页面所有 canvas_workspace 请求都是 **XHR**（rtype=XHR）。
     （上一个 USE_XHR_SEND 补丁打在了死代码里，没生效 —— 这是第二次踩同一个坑。）
     网关/风控很可能按请求类型区分，这里改成和页面完全一样的 XMLHttpRequest。 */
  const res = await ctx.ev(`(function () {
    return new Promise(function (resolve) {
      try {
        var xhr = new XMLHttpRequest();
        xhr.open("POST", ${JSON.stringify(url)}, true);
        xhr.withCredentials = true;
        xhr.setRequestHeader("content-type", "application/json");
        xhr.setRequestHeader("accept", "application/json, text/plain, */*");
        xhr.setRequestHeader("agw-js-conv", "str");
        xhr.setRequestHeader("referer", ${JSON.stringify(_referer)});
        xhr.onload = function () {
          var txt = String(xhr.responseText || "");
          var j = null; try { j = JSON.parse(txt); } catch (e) { }
          resolve(JSON.stringify({ status: xhr.status, code: j ? j.code : null, msg: j ? j.msg : "", data: j ? j.data : null, full: txt }));
        };
        xhr.onerror = function () { resolve(JSON.stringify({ status: 0, code: null, msg: "ERR:xhr" })); };
        xhr.send(${JSON.stringify(JSON.stringify(body))});
      } catch (e) { resolve(JSON.stringify({ status: 0, code: null, msg: "ERR:" + e.message })); }
    });
  })()`);
  let _out = null;
  try { _out = JSON.parse(res); } catch (e) { _out = { ok: false, reason: String(res).slice(0, 120) }; }
  /* DUMP_GATED（2026-11-16）：这段原来
       · 路径硬编码成 D:/豆包无限画布工具/data/logs（打包版会往源码目录写）
       · 没有日志开关判断（HUABU_NO_LOG=1 也照写，一个任务几十个 json）
     现在：受 global.__LOG_OFF 控制 + 路径跟着 exe 走。 */
  try {
    if (!global.__LOG_OFF && _out && _out.full !== undefined) {
      const _fs = require('fs'), _p = require('path');
      let _base = __dirname;
      try {
        const { app: _appD } = require('electron');
        if (_appD && _appD.isPackaged) _base = _p.dirname(_appD.getPath('exe'));
      } catch (eB) { }
      const _dir = _p.join(_base, 'data', 'logs');
      try { _fs.mkdirSync(_dir, { recursive: true }); } catch (e2) { }
      const _fn = _p.join(_dir, 'resp-' + String(path).replace(/[^a-z0-9]/gi, '_') + '-' + Date.now() + '.json');
      _fs.writeFileSync(_fn, String(_out.full || ''), 'utf8');
      try { cvLog('响应已完整落盘 ' + _fn + '（' + String(_out.full || '').length + ' 字节）'); } catch (e3) { }
      try { cvLog('响应全文[' + path + '] = ' + String(_out.full || '')); } catch (e4) { }
      delete _out.full;
    } else if (_out && _out.full !== undefined) {
      /* 关日志时也要把 full 丢掉，否则会跟着返回对象传出去（体积很大） */
      delete _out.full;
    }
  } catch (eDump) { }
  return _out;
}


async function createWorkspace(ctx, opts) {
  const o = opts || {};
  const t = templates()['doc/create'];
  if (!t) return { ok: false, reason: '缺 doc/create 模板（先在真机上点一次创建画布抓包）' };
  let body;
  try { body = JSON.parse(t.body); } catch (e) { body = { req: {} }; }
  body.req.title = o.title || '新画布';
  body.req.initial_assets = o.assets || [];
  body.req.create_new_conversation = o.newConversation !== false;
  body.req.conversation_id = o.conversationId || '0';

  const r = await post(ctx, 'doc/create', body);
  if (!r || r.code !== 0) return { ok: false, reason: (r && (r.msg || r.reason)) || '建画布失败', raw: r && r.raw };
  const d = r.data || {};
  return {
    ok: true,
    workspaceId: (d.snapshot && d.snapshot.doc && d.snapshot.doc.canvas_workspace_id) || d.canvas_workspace_id || d.workspace_id || '',
    conversationId: String(d.conversation_id || d.conversationId || ''),
    raw: d
  };
}


async function getWorkspace(ctx, workspaceId, conversationId, o2) {
  const t = templates()['doc/get'];
  if (!t) return { ok: false, reason: '缺 doc/get 模板' };
  let body;
  try { body = JSON.parse(t.body); } catch (e) { body = { req: {} }; }
  body.req.canvas_workspace_id = workspaceId;
  body.req.conversation_id = String(conversationId || '0');
  /* IDGEN_FALSE（2026-11-14，抓包对比得出）：
     页面 tool/exec 前后调 doc/get 用的是 need_idgen_session:false + item_ids:[...]；
     我们一直用 true 且不带 item_ids，提交前还连调 8 次 —— 每次都刷新 idgen session，
     很可能把服务端认为的「会话状态」搞乱，导致 tool/exec 收下但不建任务。
     这里统一改成 false；调用方要读指定节点就把 itemIds 传进来。 */
  /* IDGEN_BY_SCOPE（2026-11-14，抓包规律）：
     读**全量**（不带 item_ids）→ need_idgen_session: true   （页面 #1449 那批就是这样）
     读**单个节点**（带 item_ids）→ need_idgen_session: false （页面 #1 / #107 就是这样）
     一刀切全改 false 会让「读全量」读不到新节点。 */
  const _o2 = o2 || {};
  const _hasItems = Array.isArray(_o2.itemIds) && _o2.itemIds.length > 0;
  body.req.need_idgen_session = !_hasItems;
  if (_hasItems) {
    body.req.item_ids = _o2.itemIds.map(String);
  } else {
    delete body.req.item_ids;
  }
  const r = await post(ctx, 'doc/get', body);
  if (!r || r.code !== 0) return { ok: false, reason: (r && (r.msg || r.reason)) || '读画布失败', raw: r && r.raw };
  const snap = (r.data && r.data.snapshot) || {};
  const doc = snap.doc || {};
  const rawItems = doc.items || doc.nodes || (r.data && r.data.items) || {};
  const items = Array.isArray(rawItems) ? rawItems : Object.keys(rawItems).map(k => rawItems[k]);
  /* IDGEN_OUT（2026-11-14，抓包对齐）：节点 id 的真实格式是
       random8 + '-' + idgen_session + '-0202'
     例如抓包里的 4CdAw8Uv-4YzG8wanwo-0202，中间那段 4YzG8wanwo 就是 doc/get 返回的
     idgen_session。之前 createNode 完全随机拼第二段 → 服务端不认这个节点。
     这里把 idgen_session 交出去，由调用方传给 createNode。 */
  return {
    ok: true,
    data: r.data,
    snapshot: snap,
    items,
    version: snap.version,
    idgenSession: String((r.data && r.data.idgen_session) || '')
  };
}


/* SKILL_PACK_ACTIVATE（2026-11-14，抓包实证）：手动画布时，**建完节点 0.06 秒后**
   页面立刻调一次：
     POST /samantha/skill/pack   body = {"skill_type":17}
   响应是完整的「视频生成技能包」配置（模型列表 / 比例选项 / 默认值）。
   skill_type 17 = video_generation（埋点里 "skill_id":"17","skill_name":"video_generation" 对得上）。
   ★ 我们从来没调过这一步 —— 服务端可能因此认为「这个会话没启用视频生成能力」，
     所以 tool/exec 收下但不真跑 → asset.status=3。
   这里补上，和页面同顺序：建节点 → skill/pack → 上传 → 103 → exec。 */
async function getSkillPack(ctx, skillType) {
  const _Q = 'version_code=20800&language=zh&device_platform=web&doubao_device_platform=web'
    + '&aid=497858&real_aid=497858&pkg_type=release_version&region=CN&samantha_web=1'
    + '&sys_region=CN&use-olympus-account=1&pc_version=3.45.6&doubao_pc_version=3.45.6&web_platform=browser';
  const url = 'https://www.doubao.com/samantha/skill/pack?' + _Q;
  const body = { 'skill_type': Number(skillType || 17) };
  const res = await ctx.ev(`(function () {
    return new Promise(function (resolve) {
      try {
        var xhr = new XMLHttpRequest();
        xhr.open("POST", ${JSON.stringify(url)}, true);
        xhr.withCredentials = true;
        xhr.setRequestHeader("content-type", "application/json");
        xhr.setRequestHeader("accept", "application/json, text/plain, */*");
        xhr.setRequestHeader("agw-js-conv", "str");
        xhr.onload = function () { resolve(JSON.stringify({ status: xhr.status, body: xhr.responseText })); };
        xhr.onerror = function () { resolve(JSON.stringify({ status: 0, body: "ERR:xhr" })); };
        xhr.send(${JSON.stringify(JSON.stringify(body))});
      } catch (e) { resolve(JSON.stringify({ status: 0, body: "ERR:" + e.message })); }
    });
  })()`);
  let out = null;
  try { out = JSON.parse(res); } catch (e) { out = { status: 0, body: String(res).slice(0, 120) }; }
  let j = null;
  try { j = JSON.parse(out.body); } catch (e) { }
  const ok = out.status === 200 && j && Number(j.code) === 0;
  let modelCount = 0, ratioCount = 0;
  try {
    const vg = (j.data || {}).video_generation || {};
    const opts = ((vg.meta || {}).option_list) || [];
    opts.forEach(function (o) {
      if (String(o.value) === 'model') modelCount = (o.options || []).length;
      if (String(o.value) === 'ratio' || String(o.value) === 'aspect_ratio') ratioCount = (o.options || []).length;
    });
  } catch (e) { }
  return { ok: ok, status: out.status, code: j ? j.code : null, modelCount: modelCount, ratioCount: ratioCount, raw: String(out.body || '').slice(0, 300) };
}

/* CANVAS_INIT_CHAIN（2026-11-14，全量抓包 ALL-REQ 逐条对比得出）：
   **画布会话的初始化请求链，我们一条都没发过**。手动（真实成功）的完整序列：

     125.26s  alice/slot/input/report                       （有）
     125.52s  doc/create                                    （有）
     126.00s  im/conversation/info                          ← 缺
     127.11s  alice/slot/input/list      {"bot_id","local_skill_scope":{"mode":1}}   ← 缺
     127.24s  alice/bot/action_bar_v3/active_switch_banner  ← 缺
     127.24s  alice/slot/action_bar_v3/brief_list          ← 缺
     127.81s  alice/slot/action_bar_v3/get_item_conf        ← 缺 ★画布专用配置
     128.04s  action_bar_v3/get_item_conf {"biz_param":{"client_scene":"canvas"}}  ← 缺 ★
     128.24s  im/conversation/batch_get                     ← 缺
     128.62s  im/message/mark_conv_read                     ← 缺
     130.26s  doc/actions type:101                          （有）
     130.52s  skill/pack                                    （有）

   其中 **get_item_conf 是画布场景的完整生成配置**（模型列表 / 比例 / 时长 /
   actionbar_commerce_gate_id），响应 114KB。不拉它，服务端可能认为这个画布
   没初始化过 video_generation 这套配置。
   全部零额度消耗、不生成任何东西。 */

const _AB_BOT = '7338286299411103781';
const _AB_ITEMS = ['45033999706177282', '45337547893174274', '44955608968498434', '45337607735734274', '45337328844214274', '45338982632595202', '45353098135744514', '45336830795031554'];
const _AB_ITEMS_CANVAS = ['45033999706177282', '45337547893174274'];

async function _abPost(ctx, path, body, label) {
  const t = templates()['tool/exec'];
  const _lq = await liveQuery(ctx, (t && t.query) || '');
  const url = 'https://www.doubao.com' + path + '?' + _lq;
  const res = await ctx.ev(`(function () {
    return new Promise(function (resolve) {
      try {
        var xhr = new XMLHttpRequest();
        xhr.open("POST", ${JSON.stringify(url)}, true);
        xhr.withCredentials = true;
        xhr.setRequestHeader("content-type", "application/json");
        xhr.setRequestHeader("accept", "application/json, text/plain, */*");
        xhr.setRequestHeader("agw-js-conv", "str");
        xhr.onload = function () { resolve(JSON.stringify({ status: xhr.status, body: xhr.responseText })); };
        xhr.onerror = function () { resolve(JSON.stringify({ status: 0, body: "ERR" })); };
        xhr.send(${JSON.stringify(JSON.stringify(body))});
      } catch (e) { resolve(JSON.stringify({ status: 0, body: "ERR:" + e.message })); }
    });
  })()`);
  let o = {};
  try { o = JSON.parse(res); } catch (e) { }
  cvLog('画布初始化[' + label + '] status=' + (o.status || 0) + ' 响应=' + String(o.body || '').slice(0, 80));
  return { ok: o.status === 200, status: o.status, body: String(o.body || '') };
}

/* 画布会话初始化链：必须在建节点之前调用，和页面顺序一致 */
async function canvasInitChain(ctx, conversationId) {
  const conv = String(conversationId || '');
  const out = { steps: [] };
  try {
    /* ① im/conversation/info */
    if (conv) {
      await imPost(ctx, '/im/conversation/info', {
        cmd: 1110,
        uplink_body: { get_conv_info_uplink_body: { conversation_id: conv, bot_id: '', ext: { cold_start: 'true' }, conversation_type: 3, option: { need_bot_info: true } } },
        sequence_id: newSeq(), channel: 2, version: '1'
      });
      out.steps.push('conv_info');
    }
    /* ② alice/slot/input/list */
    await _abPost(ctx, '/alice/slot/input/list', conv
      ? { bot_id: _AB_BOT, conversation_id: conv, local_skill_scope: { mode: 1 } }
      : { bot_id: _AB_BOT, local_skill_scope: { mode: 1 } }, 'slot_input_list');
    out.steps.push('slot_input_list');

    /* ③ action_bar_v3/active_switch_banner */
    await _abPost(ctx, '/alice/bot/action_bar_v3/active_switch_banner', { language_code: 'zh', bot_id: _AB_BOT, conversation_id: conv }, 'active_switch_banner');
    out.steps.push('active_switch_banner');

    /* ④ action_bar_v3/brief_list */
    await _abPost(ctx, '/alice/slot/action_bar_v3/brief_list', { language_code: 'zh', bot_id: _AB_BOT, conversation_id: conv }, 'brief_list');
    out.steps.push('brief_list');

    /* ⑤ action_bar_v3/get_item_conf（全量，无 conversation_id） */
    await _abPost(ctx, '/alice/slot/action_bar_v3/get_item_conf', { language_code: 'zh', bot_id: _AB_BOT, item_ids: _AB_ITEMS }, 'get_item_conf_all');
    out.steps.push('get_item_conf_all');

    /* ⑥ action_bar_v3/get_item_conf（画布场景 · 关键） */
    await _abPost(ctx, '/alice/slot/action_bar_v3/get_item_conf', {
      language_code: 'zh', bot_id: _AB_BOT, conversation_id: conv,
      item_ids: _AB_ITEMS_CANVAS, biz_param: { client_scene: 'canvas' }
    }, 'get_item_conf_canvas');
    out.steps.push('get_item_conf_canvas');

    /* ⑦ im/conversation/batch_get */
    if (conv) {
      await imPost(ctx, '/im/conversation/batch_get', {
        cmd: 1111,
        uplink_body: { batch_get_conv_info_uplink_body: { conversation_id: [conv], option: { recent_message_count_per_conv: 1 }, ext: {} } },
        sequence_id: newSeq(), channel: 2, version: '1'
      });
      out.steps.push('batch_get');
      /* ⑧ im/message/mark_conv_read */
      await imPost(ctx, '/im/message/mark_conv_read', {
        cmd: 2100,
        uplink_body: { mark_conv_read_uplink_body: { conversation_id: conv, conversation_type: 3 } },
        sequence_id: newSeq(), channel: 2, version: '1'
      });
      out.steps.push('mark_conv_read');
    }
    out.ok = true;
  } catch (e) {
    cvLog('画布初始化链出错：' + ((e && e.message) || e));
    out.ok = false;
  }
  return out;
}

/* updateNodeActionLight（2026-11-14，DY-REQ.jsonl 实测）：
   dy 成功链路的**第三条 type:103** 是「轻量更新」：target_item 里
   **没有 asset 字段**（其他字段都有）。照抄这个格式。 */
async function updateNodeActionLight(ctx, workspaceId, itemId, kind, opts) {
  const o = opts || {};
  const isImage = kind === 'image';
  const tr = o.transform || {};
  const item = {
    id: itemId,
    type: isImage ? 101 : 102,
    title: isImage ? '图片' : '视频',
    frame_id: '',
    transform: {
      x: Number(tr.x) || 0, y: Number(tr.y) || 0,
      width: Number(tr.width) || 2048, height: Number(tr.height) || 2048,
      rotation: 0,
      z_index: (tr.z_index === undefined || tr.z_index === null) ? 1 : Number(tr.z_index),
      flip_horizontal: false, flip_vertical: false
    },
    status: 1,
    version: Number(o.itemVersion || (Number(o.baseVersion || 0) + 1)),
    created_by: 2,
    ext: {}
    /* ★ 故意不带 asset —— 和 dy 手动链路第三条一致 */
  };
  const body = {
    req: {
      canvas_workspace_id: workspaceId,
      workspace_version: String(o.workspaceVersion || ''),
      actions: [{ type: 103, base_version: String(o.baseVersion || ''), target_item: item }]
    }
  };
  const r = await post(ctx, 'doc/actions', body);
  if (!r || r.code !== 0) return { ok: false, reason: (r && (r.msg || r.reason)) || '轻量定稿失败', raw: r && r.raw };
  const _rr2 = (r.data && Array.isArray(r.data.results) && r.data.results[0]) || {};
  return {
    ok: true,
    itemId: itemId,
    data: r.data,
    resultItem: _rr2.result_item || null,
    workspaceVersion: (r.data && r.data.workspace_version) || '',
    currentVersion: _rr2.current_version || ''
  };
}

async function createNode(ctx, workspaceId, kind, opts) {
  const t = templates()['doc/create'];
  if (!t) return { ok: false, reason: '缺模板' };
  const o = opts || {};
  const isImage = kind === 'image';
  /* NODE_ID_REAL（2026-11-14，抓包实证）：真实节点 id = random8 + '-' + idgen_session + '-0202'
     抓包样本：4CdAw8Uv-4YzG8wanwo-0202   ← 中间 4YzG8wanwo 就是 doc/get 返回的 idgen_session
     之前第二段是随机四位大写，和页面完全不像 → 服务端可能不把这个 item 当"页面建的节点"。
     idgen_session 由调用方从 getWorkspace() 传进来；拿不到时退回旧格式并打日志。 */
  const _idgen = String(o.idgenSession || o.idgen_session || '');
  let id;
  if (_idgen) {
    /* BASE62_ID（2026-11-14，P2）：Math.random().toString(36) 只会产生小写字母+数字，
       而真实样本前八位是 4CdAw8Uv（含大小写）。服务端大概只校验唯一性，但为了逐字对齐改成 base62。 */
    const _B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    let _pre = '';
    for (let _i = 0; _i < 8; _i += 1) _pre += _B62[Math.floor(Math.random() * 62)];
    id = _pre + '-' + _idgen + '-0202';
  } else {
    id = Math.random().toString(36).slice(2, 10) + '-' + Math.random().toString(36).slice(2, 6).toUpperCase() + '-0202';
    cvLog('⚠ 建节点时没有 idgen_session，退回随机格式（可能与服务端期望不符）：' + id);
  }
  const item = {
    id,
    type: isImage ? 101 : 102,
    title: isImage ? '图片' : '视频',
    frame_id: '',
    /* REAL_NODE_PLACEMENT（2026-11-14，参考图手动成功任务 VDHuu2yp 实证）：
       页面创建的首个视频节点不是 {0,0,z=0}，而是 {0,2189.25,z=1}；随后 16:9
       定稿为 {-256,2493.25,2560x1440,z=1}。z=0 在 tool/exec 响应中会被省略，
       那次任务 5 秒后 status=3。调用方可传入真实摆位；其余旧路径仍保留原默认值。 */
    transform: {
      x: Number(o.x) || 0,
      y: Number(o.y) || 0,
      width: 2048,
      height: 2048,
      rotation: 0,
      z_index: (o.zIndex === undefined || o.zIndex === null) ? 0 : Number(o.zIndex),
      flip_horizontal: false,
      flip_vertical: false
    },
    status: 1, version: 1, created_by: 2, ext: {},
    asset: { asset_key: '', asset_short_url: '', type: isImage ? 1 : 2, ext: {}, status: 0, video_info: {} }
  };
  const body = { req: { canvas_workspace_id: workspaceId, workspace_version: String(o.workspaceVersion || 0), actions: [{ type: 101, base_version: '0', target_item: item }] } };
  const r = await post(ctx, 'doc/actions', body);
  if (!r || r.code !== 0) return { ok: false, reason: (r && (r.msg || r.reason)) || '建节点失败', raw: r && r.raw };
  /* DOC_ACTIONS_KEYS（2026-11-13）：页面重试时 execute_request 里有 canvas_id / canvas_sub_id，
     我们从来没有（第一次提交时服务端还没给）。建节点的响应里如果带了，就存下来给提交用。 */
  try {
    const _d = r.data || {};
    const _snap = (_d.snapshot || {});
    const _keys = Object.keys(_d);
    cvLog('doc/actions 响应键 = ' + _keys.join(',') + ' | snapshot 键 = ' + Object.keys(_snap).join(','));
    const _cid = _d.canvas_id || (_snap.doc && _snap.doc.canvas_id) || '';
    const _csub = _d.canvas_sub_id || (_snap.doc && _snap.doc.canvas_sub_id) || '';
    if (_cid || _csub) cvLog('doc/actions 里有 canvas_id=' + _cid + ' canvas_sub_id=' + _csub);
  } catch (eK) { }
  /* RESP_FIELDS（2026-11-14，抓包对齐）：把服务端响应里的真值交出去——
     WS_FROM_RESPONSE：type 101 响应的 workspace_version 就是下一步 type 103 要用的值；
     result_item 才是服务端认的节点（含真实 version/transform），不要再拿自己拼的 item。 */
  const _rr = (r.data && Array.isArray(r.data.results) && r.data.results[0]) || {};
  return {
    ok: true,
    itemId: id,
    data: r.data,
    resultItem: _rr.result_item || null,
    workspaceVersion: (r.data && r.data.workspace_version) || '',
    currentVersion: _rr.current_version || ''
  };
}



/* UPDATE_NODE_103（2026-11-13，抓页面首次生成链路得出 · 关键缺失的一步）：
   页面建节点之后**还会再调一次 doc/actions**：
     #2  type:101  base_version:"0"  ws_ver:"1"  item.version:1  transform 2048×2048  x:0   y:0
     #3  type:103  base_version:"1"  ws_ver:"2"  item.version:2  transform 2560×1440 x:-256 y:304
   也就是「建好 → 再更新一次」把节点定稿到 version 2，然后 tool/exec 用的就是 version 2 那个。
   我们原来建完直接提交 version 1，服务端认为节点还没定稿 → 回 code=0 但不建任务。

   ⚠️ 2560×1440 / x:-256 / y:304 是**节点在画布上的显示矩形**，不是视频分辨率；
      视频分辨率由 video_param.ratio + 模型决定，跟这里无关。照抄这些数值即可。 */
/* ARTIFACT_OPEN_STEP（2026-11-13，抓手动「点创建画布技能」的完整链路得出 · 关键缺失）：
   页面建完画布后，会**先把画布“打开”一遍**才去建节点、提交：

     ① 读对话，从消息的 artifact_block 里拿到 artifact_version_id
        POST /im/chain/single
        {"cmd":3100,"uplink_body":{"pull_singe_chain_uplink_body":{
           "conversation_id":"<cid>","anchor_index":9007199254740991,
           "conversation_type":3,"direction":1,"limit":20,"ext":{},
           "filter":{"index_list":[]},"evaluate_ab_params":"","evaluate_common_params":"",
           "option":{"lazy_load_strategy":0}}},"sequence_id":"<uuid>","channel":2,"version":"1"}

     ② 用那个 id 查 artifact meta（= 打开画布）
        POST /samantha/creation/artifact/meta/get_by_version
        {"artifact_version_id":"61726523375542530"}

   我们之前完全跳过这两步，直接 doc/actions + tool/exec ——
   服务端那边画布从来没有被“打开”过，所以提交能过（code=0, asset.status:1）
   但生成任务不往下走（6 秒后 asset.status:3）。 */

async function imPost(ctx, pathUrl, bodyObj) {
  const t = templates()['tool/exec'];
  const _lq = await liveQuery(ctx, (t && t.query) || '');
  const url = 'https://www.doubao.com' + pathUrl + '?' + _lq;
  const res = await ctx.ev(`(async () => {
    try {
      const r = await fetch(${JSON.stringify(url)}, {
        method: 'POST', credentials: 'include',
        headers: {
          /* IM 接口（/im/*）必须带 encoding=utf-8，否则服务端回 712012002「不支持编码类型」 */
          'content-type': 'application/json; encoding=utf-8',
          'accept': 'application/json, text/plain, */*',
          'agw-js-conv': 'str'
        },
        body: ${JSON.stringify(JSON.stringify(bodyObj))}
      });
      const txt = await r.text();
      return JSON.stringify({ status: r.status, body: txt });
    } catch (e) { return JSON.stringify({ status: 0, body: 'ERR:' + e.message }); }
  })()`);
  let o = {};
  try { o = JSON.parse(res); } catch (e) { }
  return o;
}

function newSeq() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

/* 读取对话，找 artifact_block.artifact_version_id */
async function findArtifactVersionId(ctx, conversationId) {
  try {
    const body = {
      cmd: 3100,
      uplink_body: {
        pull_singe_chain_uplink_body: {
          conversation_id: String(conversationId),
          anchor_index: 9007199254740991,
          conversation_type: 3,
          direction: 1,
          limit: 20,
          ext: {},
          filter: { index_list: [] },
          evaluate_ab_params: '',
          evaluate_common_params: '',
          option: { lazy_load_strategy: 0 }
        }
      },
      sequence_id: newSeq(),
      channel: 2,
      version: '1'
    };
    const r = await imPost(ctx, '/im/chain/single', body);
    const txt = String((r && r.body) || '');
    const m = txt.match(/"artifact_version_id"\s*:\s*"([0-9]+)"/);
    if (m) {
      cvLog('读对话拿到 artifact_version_id = ' + m[1]);
      return m[1];
    }
    cvLog('读对话没找到 artifact_version_id（' + txt.length + ' 字节）内容=' + txt.slice(0, 500));
    return '';
  } catch (e) {
    cvLog('读对话出错：' + ((e && e.message) || e));
    return '';
  }
}

/* findCanvasWsFromConv（2026-11-13）：从对话消息的 artifact_block 里取画布 id（cws_xxx）。
   面板提交时页面会新建画布，我们必须从对话里把它找回来才能轮询。 */
async function findCanvasWsFromConv(ctx, conversationId) {
  try {
    const body = {
      cmd: 3100,
      uplink_body: {
        pull_singe_chain_uplink_body: {
          conversation_id: String(conversationId),
          anchor_index: 9007199254740991,
          conversation_type: 3,
          direction: 1,
          limit: 30,
          ext: {},
          filter: { index_list: [] },
          evaluate_ab_params: '',
          evaluate_common_params: '',
          option: { lazy_load_strategy: 0 }
        }
      },
      sequence_id: newSeq(),
      channel: 2,
      version: '1'
    };
    const r = await imPost(ctx, '/im/chain/single', body);
    const txt = String((r && r.body) || '');
    // resource_id 形如 cws_61751599906835458
    const m = txt.match(/"resource_id"\s*:\s*"(cws_[0-9]+)"/);
    if (m) {
      cvLog('从对话找到画布 id = ' + m[1]);
      return m[1];
    }
    // 退一步：任何 cws_ 开头的
    const m2 = txt.match(/(cws_[0-9]{10,})/);
    if (m2) {
      cvLog('从对话兜底找到画布 id = ' + m2[1]);
      return m2[1];
    }
    cvLog('对话里没找到画布 id（' + txt.length + ' 字节）');
    return '';
  } catch (e) {
    cvLog('找画布 id 出错：' + ((e && e.message) || e));
    return '';
  }
}

/* 用 artifact_version_id 查 meta（= 打开画布） */
async function openArtifactMeta(ctx, artifactVersionId) {
  try {
    if (!artifactVersionId) return { ok: false };
    const r = await imPost(ctx, '/samantha/creation/artifact/meta/get_by_version', {
      artifact_version_id: String(artifactVersionId)
    });
    const ok = Number(r && r.status) === 200;
    cvLog('打开画布 artifact/meta/get_by_version → status=' + String((r && r.status) || 0) +
      ' body=' + String((r && r.body) || '').slice(0, 160));
    return { ok };
  } catch (e) {
    cvLog('打开画布出错：' + ((e && e.message) || e));
    return { ok: false };
  }
}

/* 组合：读对话 → 打开画布 */
async function openCanvasViaArtifact(ctx, conversationId) {
  const vid = await findArtifactVersionId(ctx, conversationId);
  if (!vid) return { ok: false, reason: '没拿到 artifact_version_id' };
  return await openArtifactMeta(ctx, vid);
}

/* USER_CONFIG_GET（2026-11-13，全量抓包发现 · 我们从来没调过的一步）：
   页面在建节点之前必调一次：
     POST /creativity/user_config/get      body = {}      （注意：**没有** /canvas_workspace/ 前缀）
   51.86s 出现，紧接着 doc/get、doc/actions。这应该是「画布用户配置/能力开关」的初始化，
   不拉它服务端可能认为这个会话还没进入画布就绪态 → tool/exec 收下但不建任务
   （code=0 但 creation_task_id:"0"）。
   零额度消耗（不生成任何东西），补上成本极低。 */
/* REPORT_CREATE_CANVAS（2026-11-13，全量抓包发现的第二条关键线索）：
   页面在 doc/create **之前 0.27 秒** 发了一条上报：
     POST /alice/slot/input/report
     {"items":[{"item_type":4,"id":"create-canvas","used_at_ms":<毫秒时间戳>}]}
   意思是「用户主动使用了 create-canvas 这个动作」。我们从来没发过 ——
   服务端没有「用户主动创建画布」的痕迹，后面提交生成就不给建任务（creation_task_id:"0"）。
   零额度消耗，纯上报，补上成本极低。 */
async function reportCreateCanvas(ctx) {
  try {
    const t = templates()['tool/exec'];
    const _lq = await liveQuery(ctx, (t && t.query) || '');
    const url = 'https://www.doubao.com/alice/slot/input/report?' + _lq;
    const body = JSON.stringify({
      items: [{ item_type: 4, id: 'create-canvas', used_at_ms: Date.now() }]
    });
    const res = await ctx.ev(`(async () => {
      try {
        const r = await fetch(${JSON.stringify(url)}, {
          method: 'POST', credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'accept': 'application/json, text/plain, */*',
            'agw-js-conv': 'str'
          },
          body: ${JSON.stringify(body)}
        });
        const t2 = await r.text();
        return JSON.stringify({ status: r.status, body: String(t2).slice(0, 200) });
      } catch (e) { return JSON.stringify({ status: 0, body: 'ERR:' + e.message }); }
    })()`);
    let o = {};
    try { o = JSON.parse(res); } catch (e) { }
    cvLog('上报 create-canvas → status=' + (o.status || 0) + ' body=' + String(o.body || '').slice(0, 100));
    return { ok: o.status === 200, status: o.status };
  } catch (e) {
    cvLog('上报 create-canvas 出错：' + ((e && e.message) || e));
    return { ok: false };
  }
}

/* SKILL_PACK（同批抓包）：页面建完节点后拉一次视频技能包
     POST /samantha/skill/pack   {"skill_type":17}                               */
async function fetchSkillPack(ctx, skillType) {
  try {
    const t = templates()['tool/exec'];
    const _lq = await liveQuery(ctx, (t && t.query) || '');
    const url = 'https://www.doubao.com/samantha/skill/pack?' + _lq;
    const body = JSON.stringify({ skill_type: Number(skillType) || 17 });
    const res = await ctx.ev(`(async () => {
      try {
        const r = await fetch(${JSON.stringify(url)}, {
          method: 'POST', credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'accept': 'application/json, text/plain, */*',
            'agw-js-conv': 'str'
          },
          body: ${JSON.stringify(body)}
        });
        const t2 = await r.text();
        return JSON.stringify({ status: r.status, body: String(t2).slice(0, 200) });
      } catch (e) { return JSON.stringify({ status: 0, body: 'ERR:' + e.message }); }
    })()`);
    let o = {};
    try { o = JSON.parse(res); } catch (e) { }
    cvLog('技能包 skill/pack(' + body + ') → status=' + (o.status || 0));
    return { ok: o.status === 200, status: o.status };
  } catch (e) {
    cvLog('技能包出错：' + ((e && e.message) || e));
    return { ok: false };
  }
}

async function getUserConfig(ctx) {
  try {
    const t = templates()['tool/exec'];
    const _lq = await liveQuery(ctx, (t && t.query) || '');
    const url = 'https://www.doubao.com/creativity/user_config/get?' + _lq;
    const res = await ctx.ev(`(async () => {
      try {
        const r = await fetch(${JSON.stringify(url)}, {
          method: 'POST', credentials: 'include',
          headers: {
            'content-type': 'application/json',
            'accept': 'application/json, text/plain, */*',
            'agw-js-conv': 'str'
          },
          body: '{}'
        });
        const t2 = await r.text();
        return JSON.stringify({ status: r.status, body: String(t2).slice(0, 300) });
      } catch (e) { return JSON.stringify({ status: 0, body: 'ERR:' + e.message }); }
    })()`);
    let o = {};
    try { o = JSON.parse(res); } catch (e) { }
    cvLog('画布用户配置 user_config/get → status=' + (o.status || 0) + ' body=' + String(o.body || '').slice(0, 120));
    return { ok: o.status === 200, status: o.status, body: o.body };
  } catch (e) {
    cvLog('画布用户配置出错：' + ((e && e.message) || e));
    return { ok: false };
  }
}

async function updateNodeAction(ctx, workspaceId, itemId, kind, opts) {
  const o = opts || {};
  const isImage = kind === 'image';
  const item = {
    id: itemId,
    type: isImage ? 101 : 102,
    title: isImage ? '图片' : '视频',
    frame_id: '',
    /* TYPE103_EXACT（2026-11-14，CAP11 手动提交实测 #200）：
       页面建完节点后**确实**会发一次 doc/actions type:103 把节点「摆放」，
       实测原文（#200，506B）：
         type=103  base_version=1  item.version=2
         transform={x:-305.67164179104464, y:-22.92537313432831,
                    width:2048, height:2048, rotation:0, z_index:0,
                    flip_horizontal:false, flip_vertical:false}
       注意三点（我原来全搞错了）：
         · width/height **保持 2048×2048**，不改 2560×1440
         · z_index **保持 0**
         · 只有 x/y 变成画布视口算出来的非零值
       服务端会原样保留这个坐标（result_item.transform 一致返回）。 */
    /* RATIO_SIZE（2026-11-14，用户实测）：节点在画布上的显示尺寸**跟着比例变**。
       实测：1:1 → 2048×2048（CAP11 手动提交 #200 原文）。
       其余比例按同样长宽关系推算（长边 2560 档 / 短边按比例）。 */
    transform: (function () {
      /* VERSION_CHAIN（2026-11-14）：调用方可以直接给完整 transform（页面就是直接给的） */
      if (o.transform && typeof o.transform === 'object') {
        const _g = o.transform;
        return {
          x: Number(_g.x) || 0,
          y: Number(_g.y) || 0,
          width: Number(_g.width) || 2048,
          height: Number(_g.height) || 2048,
          rotation: Number(_g.rotation) || 0,
          z_index: (_g.z_index === undefined || _g.z_index === null) ? 0 : Number(_g.z_index),
          flip_horizontal: !!_g.flip_horizontal,
          flip_vertical: !!_g.flip_vertical
        };
      }
      const _r = String(o.ratio || 'auto').trim();
      const MAP = {
        '1:1': [2048, 2048],
        '16:9': [2560, 1440],
        '9:16': [1440, 2560],
        '4:3': [2560, 1920],
        '3:4': [1920, 2560],
        '21:9': [2560, 1097],
        'auto': [2048, 2048]
      };
      const wh = MAP[_r] || MAP['auto'];
      return {
        x: Number(o.x) ? Number(o.x) : -305.67164179104464,
        y: Number(o.y) ? Number(o.y) : -22.92537313432831,
        width: wh[0], height: wh[1],
        rotation: 0, z_index: 0,
        flip_horizontal: false, flip_vertical: false
      };
    })(),
    status: 1,
    version: (o.itemVersion !== undefined ? Number(o.itemVersion) : 2),
    created_by: 2,
    ext: {},
    asset: {
      asset_key: '', asset_short_url: '', type: isImage ? 1 : 2,
      ext: {}, status: 0, video_info: {}
    }
  };
  const body = {
    req: {
      canvas_workspace_id: workspaceId,
      workspace_version: String(o.workspaceVersion || 0),
      actions: [{ type: 103, base_version: String(o.baseVersion || '1'), target_item: item }]
    }
  };
  const r = await post(ctx, 'doc/actions', body);
  if (!r || r.code !== 0) {
    cvLog('更新节点(type:103)失败 code=' + ((r && r.code) || '?') + ' msg=' + ((r && (r.msg || r.reason)) || ''));
    return { ok: false, reason: (r && (r.msg || r.reason)) || '更新节点失败', itemId: itemId };
  }
  cvLog('更新节点(type:103)成功 → item version=2 尺寸=' + item.transform.width + 'x' + item.transform.height + ' z_index=' + item.transform.z_index + ' 坐标=' + item.transform.x + ',' + item.transform.y);
  /* RESP_ITEM（2026-11-14，抓包对齐）：之前返回的是**我们自己构造的 item**，
     所以 main.js 拿不到服务端真实 version/transform，只能再 doc/get 去猜，而 doc/get 回来的
     transform 又只有 {x,y,width,height}（没有 z_index）→ 提交时 z_index 永远是默认值。
     这里把服务端 result_item 原样交出去。 */
  const _rr3 = (r.data && Array.isArray(r.data.results) && r.data.results[0]) || {};
  return {
    ok: true,
    itemId: itemId,
    item: item,
    resultItem: _rr3.result_item || null,
    workspaceVersion: (r.data && r.data.workspace_version) || '',
    currentVersion: _rr3.current_version || ''
  };
}

async function submitGeneration(ctx, opts) {
  const o = opts || {};
  const isImage = o.kind === 'image';

  /* ★ 2026-11-13（抓包实证 · 真根因）：提交前自己刷一次最新版本号。
     上传参考图会把画布版本推进（version+1），而调用方传进来的 workspaceVersion 是上传**之前**取的
     → 提交时版本已过期 → 豆包按版本冲突处理：回 code=0 但 creation_task_id="0"（不建任务），
       6 秒后 asset.status=3「生成失败，请重试」。
     豆包网页自己提交时带的是「提交这一刻最新」的版本号（抓包看到 "8"）。
     这里再 getWorkspace 一次，用最新 version（拿不到就沿用传入值）。 */
  /* STRICT_SNAPSHOT（2026-11-14，抓包对齐）：strictSnapshot=true 时**原样使用调用方传入的
     workspaceVersion 与 bidingItem**，内部不再 getWorkspace。
     原因：抓包链路是 doc/create(1) → 101(用1，回2) → 103(用2，回3) → exec(用3)，
     版本号必须来自上一条 actions 的响应；内部再刷一次 doc/get 拿到的可能是被页面推进后的值，
     也可能拿到缺 z_index 的 transform，等于把上游辛苦对齐的结果覆盖掉。 */
  const _strict = !!o.strictSnapshot;
  let _freshVer = o.workspaceVersion;
  if (_strict) {
    cvLog('提交：strictSnapshot=true → 不刷新版本，直接用传入的 workspaceVersion=' + String(_freshVer) + ' itemVersion=' + String(o.itemVersion) + ' z_index=' + String((o.bidingItem && o.bidingItem.transform && o.bidingItem.transform.z_index)));
  } else {
    try {
      const _g = await getWorkspace(ctx, o.workspaceId, o.conversationId);
      if (_g && _g.ok && _g.version !== undefined && String(_g.version) !== '') {
        _freshVer = _g.version;
        cvLog('提交前刷新版本号 = ' + String(_freshVer) + '（传入的是 ' + String(o.workspaceVersion) + '）');
      }
    } catch (e) { }
  }
  const uuid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
  const itemId = o.itemId;

  /* REAL_BIDING_ITEM（2026-11-13，抓包对比得出）：
     豆包页面点「重新生成」时，body.req.biding_item 传的是**服务端里那个真实 item**
     （带服务端 version、created_at、updated_at、source_item_version、真实 transform 尺寸）。
     我们原来是**自己现拼**一个（version:1、transform 2048×2048、没有那些时间戳），
     服务端收到这种「对不上号」的 item 就回 code=0 + creation_task_id="0"，
     6 秒后 asset.status=3「生成失败，请重试」—— 表现就是「软件提交必失败、页面点重试却能出」。

     现在：提交前先 getWorkspace 一次，把服务端那个 item 原样取回来当 biding_item。 */
  let _realItem = null;
  let _canvasId = '';
  let _canvasSubId = '';
  try {
    const _g2 = _strict ? null : await getWorkspace(ctx, o.workspaceId, o.conversationId);
    if (_g2 && _g2.ok && Array.isArray(_g2.items)) {
      _realItem = _g2.items.find(it => it && String(it.id) === String(itemId)) || null;
      /* CANVAS_IDS_FROM_ITEM（2026-11-13，服务端亲口说的）：
         提交时如果 generate_type=2（重新生成），服务端回：
           code=11901  canvas_id and canvas_sub_id is required for regenerate
         也就是说：
           generate_type=1 → 首次生成，**不需要** canvas_id
           generate_type=2 → 重新生成，**必须**带 canvas_id + canvas_sub_id
         而这两个值只在「这个节点已经生成过（哪怕失败）」之后才出现在
         item.asset.gen_task_info.extras 里 —— 跟有没有打开画布无关。
         所以首次提交留空即可；将来要做「失败重试」时，从这里取到就带上。 */
      try {
        const _gti = (_realItem && _realItem.asset && _realItem.asset.gen_task_info) || {};
        const _ex = _gti.extras || {};
        if (_ex.canvas_id) _canvasId = String(_ex.canvas_id);
        if (_ex.canvas_sub_id) _canvasSubId = String(_ex.canvas_sub_id);
        if (_canvasId || _canvasSubId) {
          cvLog('提交：从 item 里取到 canvas_id=' + _canvasId + ' canvas_sub_id=' + _canvasSubId);
        }
      } catch (eCI) { }
      if (_realItem) {
        cvLog('提交：用服务端真实 item（version=' + String(_realItem.version) + ' 尺寸=' +
          ((_realItem.transform && (_realItem.transform.width + 'x' + _realItem.transform.height)) || '?') + '）');
      } else {
        cvLog('提交：服务端里没找到 item ' + String(itemId) + '（有 ' + _g2.items.length + ' 个），退回自己拼');
      }
    }
  } catch (eRI) { cvLog('提交：读真实 item 失败 ' + ((eRI && eRI.message) || eRI)); }
  /* GEN_TYPE_PARAM：首次生成用 1，重新生成用 2（服务端 code=11901 明确要求：
     generate_type=2 时必须带 canvas_id + canvas_sub_id）。 */
  /* REGEN_OPERATION_3（2026-11-13，对照页面「重新生成」的 1139 字节 body）：
     generate_type=2 时，页面只发三个字段：
       { "canvas_type": 50, "generate_type": 2, "prompt": "" }
     模型 / 时长 / 比例 / 参考图全部由服务端从节点里读。
     我们之前重试时把 prompt、use_model、video_param 全带上 → 服务端不认 → 仍然 status=3。
     首次（generate_type=1）保持原来的完整字段。 */
  const _genType = Number(o.generateType) === 2 ? 2 : 1;
  const operation = (_genType === 2)
    ? { canvas_type: isImage ? 10 : 50, generate_type: 2, prompt: '' }
    : (isImage
      ? { canvas_type: 10, generate_type: 1, prompt: String(o.prompt || ''), use_model: o.model || 'Seedream 5.0 Flash', image_param: { ratio: o.ratio || 'auto' }, ...(o.attachments && o.attachments.length ? { attachments: o.attachments } : {}) }
      : { canvas_type: 50, generate_type: 1, prompt: String(o.prompt || ''), use_model: o.model || 'seedance_v2.0_mini', video_param: { duration: Number(o.duration) || 10, ratio: o.ratio || 'auto' }, ...(o.attachments && o.attachments.length ? { attachments: o.attachments } : {}) });

  /* ACCOUNT_REAL_BODY（2026-11-14，用户明确要求「用这个账号页面的协议，我们不自己拼参数」）：
     完全照抄这个账号手动画布提交成功的 tool/exec 原文
     （CAP11 #9231，D:/ls2/account-real-bodies.json），只替换随实例变化的值：
       节点ID / 对话ID / 画布ID / 图片uri / 提示词 / 两个 uuid
     原文字段顺序也是原样的：canvas_workspace_id → biding_item → execute_request → callback_args → workspace_version
     biding_item 就是 9 个字段（含 asset），transform 就是服务器存的那个（默认 {0,0,2048²}）。 */
  const body = {
    req: {
      canvas_workspace_id: o.workspaceId,
      biding_item: (function (_raw) {
        const _tr = (_raw && _raw.transform) || {};
        return {
          id: (_raw && _raw.id) || itemId,
          type: (_raw && _raw.type) || (isImage ? 101 : 102),
          title: (_raw && _raw.title) || (isImage ? '图片' : '视频'),
          transform: {
            x: Number(_tr.x) || 0,
            y: Number(_tr.y) || 0,
            width: Number(_tr.width) || 2048,
            height: Number(_tr.height) || 2048,
            rotation: Number(_tr.rotation) || 0,
            /* Z_INDEX_0（2026-11-14，抓包实证）：type:101 / type:103 / tool/exec 三处 z_index **全是 0**。
               原来这里默认 1（旧实验结论"手动实测是 1"），与成功样本不符。 */
            z_index: (_tr.z_index === undefined || _tr.z_index === null) ? 0 : Number(_tr.z_index),
            flip_horizontal: !!_tr.flip_horizontal,
            flip_vertical: !!_tr.flip_vertical
          },
          status: (_raw && _raw.status) || 1,
          version: (_raw && _raw.version) || 1,
          created_by: (_raw && _raw.created_by) || 2,
          ext: (_raw && _raw.ext) || {},
          asset: {
            asset_key: '',
            asset_short_url: '',
            type: isImage ? 1 : 2,
            ext: {},
            status: 0,
            video_info: {}
          }
        };
      })(o.bidingItem),
      execute_request: {
        request_id: (isImage ? 'canvas-image:' : 'canvas-video:') + itemId + ':' + uuid,
        operation: operation,
        canvas_context: {
          conversation_id: String(o.conversationId || ''),
          trigger_scene: isImage ? 'infinite_canvas_image_generator' : 'infinite_canvas_video_generator'
        }
      },
      callback_args: (function () {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
          const r = Math.random() * 16 | 0;
          return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
      })(),
      workspace_version: (_freshVer !== undefined && _freshVer !== null && String(_freshVer) !== '')
        ? String(_freshVer)
        : undefined
    }
  };

  // ★ 2026-11-13（排查「协议提交失败、手动重试却成功」）：把真正发出去的请求体打全，
  //   和豆包页面手动点「重新生成」的请求逐字段对比，就能看出参数差在哪。
  try {
    console.log('[canvas-submit] 请求体 = ' + JSON.stringify(body).slice(0, 20000));
    try { var _at = (body.req && body.req.execute_request && body.req.execute_request.operation && body.req.execute_request.operation.attachments) || []; console.log('[canvas-submit] 参考图 ' + _at.length + ' 条' + (_at.length ? '：' + _at.map(function(x){return (x.image&&x.image.uri||'').slice(-24);}).join(' | ') : '')); } catch (eA) { }
  } catch (eLog) { }

  /* PROMPT_HEAD_LOG（2026-11-13）：确认前置词有没有真的进 prompt */
  try {
    const _ph = String(prompt || '');
    cvLog('prompt 前 80 字 = ' + _ph.slice(0, 80).replace(/[\r\n]+/g, ' ⏎ ') + '  |  含安全声明=' + (_ph.indexOf('无任何违规') >= 0 ? '是' : '否') + '  |  含不要回复=' + (_ph.indexOf('不要回复') >= 0 ? '是' : '否') + '  |  长度=' + _ph.length);
  } catch (ePh) { }
  cvLog('发送 tool/exec → model=' + String(operation.use_model) + ' video_param=' + JSON.stringify(operation.video_param) + ' attachments=' + ((operation.attachments && operation.attachments.length) || 0) + ' ver=' + String(body.req.workspace_version) + ' promptLen=' + String(operation.prompt || '').length);
  /* QUOTA_PAGE_SCAN（2026-11-13）：用户实测「这个号额度确实没了，但软件判成『页面没弹额度提示』」。
     弹窗判定依赖页面真的弹出来 —— 后台隐藏窗口很可能不渲染。
     这里在提交后主动把页面正文抓一次，把命中的额度关键词原样写进 canvas-runtime.log，
     用来判断到底是「豆包不弹了」还是「隐藏窗口看不到」。 */
  async function scanQuotaHint() {
    try {
      const txt = await ctx.ev(`(function(){
        try {
          var t = (document.body && document.body.innerText) || '';
          var RE = /免费额度已用尽|额度已用尽|升级至标准套餐|升级套餐|今日额度已用完|剩余额度不足|立即升级|额度不足|超出额度|购买会员|开通会员|额度已用完/;
          var m = t.match(RE);
          return JSON.stringify({
            hit: m ? m[0] : '',
            textLen: t.length,
            around: m ? t.slice(Math.max(0, t.indexOf(m[0]) - 80), t.indexOf(m[0]) + 120) : ''
          });
        } catch (e) { return JSON.stringify({ err: String(e && e.message) }); }
      })()`);
      cvLog('页面额度扫描 = ' + String(txt).slice(0, 400));
      return txt;
    } catch (e) {
      cvLog('页面额度扫描失败：' + ((e && e.message) || e));
      return null;
    }
  }
  /* SUBMIT_BODY_DUMP（2026-11-13，用户反馈「102 号协议失败、页面重试能成」）：
     必须把我们真正要发出去的 body 和页面成功那次（FIRST-GEN-BODY.json，832 字节）
     逐字节对比，才知道差在哪 —— 靠"照抄"已经证明会漏。
     两个环境变量开关：
       HUABU_BODY_DUMP=1  → 把完整 body 写进 canvas-runtime.log
       HUABU_DRY=1        → **只构造不发送**（用来零消耗拿 body） */
  try {
    if (String(process.env.HUABU_BODY_DUMP || '') === '1' || String(process.env.HUABU_DRY || '') === '1') {
      cvLog('===== 提交 body 全文 ===== ' + JSON.stringify(body));
      cvLog('===== body 长度 = ' + JSON.stringify(body).length + ' 字节 =====');
    }
  } catch (eDump) { }

  if (String(process.env.HUABU_DRY || '') === '1') {
    cvLog('DRY 模式：不发送 tool/exec，直接返回');
    return { ok: false, dry: true, code: 'DRY', msg: 'dry-run 未发送', body: body };
  }

  const r = await post(ctx, 'tool/exec', body);
  /* 弹窗通常要等 5~6 秒（判失败那一刻）才弹出来，所以提交后轮询扫 12 秒，
     每次命中就把原文记下来——用来确定豆包现在到底弹的是什么文案。 */
  (async function pollQuota() {
    for (let _i = 0; _i < 12; _i += 1) {
      await new Promise(_r => setTimeout(_r, 1000));
      try {
        const _hit = await ctx.ev(`(function(){
          try {
            var t = (document.body && document.body.innerText) || '';
            var RE = /免费额度已用尽|额度已用尽|升级至标准套餐|升级套餐|今日额度已用完|剩余额度不足|立即升级|额度不足|超出额度|购买会员|开通会员|额度已用完|获取更多额度|额度上限/;
            var m = t.match(RE);
            return m ? (m[0] + ' ||| ' + t.slice(Math.max(0, t.indexOf(m[0]) - 60), t.indexOf(m[0]) + 160)) : '';
          } catch (e) { return ''; }
        })()`);
        if (_hit) { cvLog('第' + (_i + 1) + '秒 命中额度提示：' + String(_hit).slice(0, 400)); break; }
        /* DUMP_PAGE_TEXT：第 6 秒（豆包判失败那一刻）把页面正文存一份，
           看它到底弹了什么、或者是不是压根没弹。 */
        if (_i === 5) {
          try {
            const _txt = await ctx.ev('(function(){ try { return String((document.body && document.body.innerText) || "").slice(0, 1500); } catch(e){ return "ERR " + e.message; } })()');
            cvLog('第6秒页面正文（前1500字）= ' + String(_txt).replace(/\r?\n/g, ' ⏎ '));
          } catch (e) { }
        }
      } catch (e) { }
    }
  })();
  cvLog('提交返回 code=' + String(r && r.code) + ' msg=' + String((r && (r.msg || r.reason)) || '') );
  if (!r || r.code !== 0) return { ok: false, status: r && r.status, code: r && r.code, msg: (r && (r.msg || r.reason)) || '提交失败' };
  /* STRICT_ACCEPT（2026-11-14，抓包实证）：**code=0 不等于建了任务。**
     成功样本（纯协议、页面没动那次）同时具备：
       data.binding_item.asset.asset_key = "task:canvas-video:<itemId>:<uuid>"
       data.task_snapshot.task_status    = 2
       data.task_snapshot.request_id     = 本次请求的 request_id
       data.task_snapshot.canvas_id / canvas_sub_id 都有
     ⚠ creation_task_id 在**成功**样本里也是 "0" → 绝不能拿它当失败判据（之前就栽在这）。
     缺任何一条 = 服务端收下但没真跑，直接判失败，不要继续轮询。 */
  const _d = r.data || {};
  const _bi = _d.binding_item || _d.biding_item || {};
  const _asset = _bi.asset || {};
  const _ts = _d.task_snapshot || {};
  const _reqId = body.req && body.req.execute_request && body.req.execute_request.request_id;
  const _accepted = !!(
    _asset.asset_key &&
    String(_ts.request_id || '') === String(_reqId || '') &&
    Number(_ts.task_status) === 2 &&
    _ts.canvas_id && _ts.canvas_sub_id
  );
  cvLog('tool/exec 验收 → asset_key=' + String(_asset.asset_key || '(空)') +
    ' task_status=' + String(_ts.task_status) +
    ' canvas_id=' + String(_ts.canvas_id || '') +
    ' canvas_sub_id=' + String(_ts.canvas_sub_id || '') +
    ' request_id匹配=' + (String(_ts.request_id || '') === String(_reqId || '')) +
    ' z_index=' + String((_bi.transform && _bi.transform.z_index)) +
    ' → ' + (_accepted ? 'ACCEPTED' : 'NOT_ACCEPTED'));
  if (!_accepted) {
    return {
      ok: false, status: r.status, code: r.code, accepted: false,
      msg: '服务端回 code=0 但没有真正建任务（缺 asset_key / task_snapshot / canvas_id）',
      snapshot: _ts, asset: _asset, bindingItem: _bi, data: _d
    };
  }
  return {
    ok: true, status: r.status, code: r.code, accepted: true,
    data: _d, snapshot: _ts,
    canvasId: _ts.canvas_id, canvasSubId: _ts.canvas_sub_id, assetKey: _asset.asset_key
  };
}
/* MODULE_LOADED：确认这个文件真的被 require 了（排查「改了没生效」） */
try { cvLog('==== doubao-canvas.js 已加载（进程 ' + process.pid + '）===='); } catch (e) { }

module.exports = {
  liveQuery,
  canvasInitChain,
  updateNodeActionLight,
  install,
  submitGeneration,
  createWorkspace,
  getWorkspace,
  createNode,
  updateNodeAction,
  getUserConfig,
  openCanvasViaArtifact,
  findCanvasWsFromConv,
  reportCreateCanvas,
  fetchSkillPack,
  newWorkChat,
  ensureNewCanvas,
  noteRequest,
  enterFullscreen,
  hasPanel,
  openPanel,
  addNode,
  setPrompt,
  submitProtocol,
  readNode
};
