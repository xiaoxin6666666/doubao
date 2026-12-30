/* ═══════════════════════════════════════════════════════════════════════════
   muse-protocol.js —— Meta Muse（muse.ai）的提交 / 等待 / 提取
   ---------------------------------------------------------------------------
   为什么单独一个文件：
     muse.ai 不是普通网站，页面只是 Meta 云端 VM 的投屏，业务全走 Noise 加密
     WebSocket（每用户一个 wss://<uuid>.metaaivm.com）。所以**没有可复用的
     明文接口**，只能在页面里操作 + 把结果从页面内存里捞出来。

   ⚠️ 端口问题（用户明确强调过两次「端口不固定」）：
     **本模块完全不用 CDP 端口。** 所有命令走 Electron 自带的
     `win.webContents.debugger`（attach 后 sendCommand），绑在窗口对象上，
     不依赖 --remote-debugging-port 是多少。pageEval / pageEvalObject 用的就是这套。

   已实测通过的四步（2026-11-17）：
     ① 上传图   DOM.setFileInputFiles      → 输入框旁出现缩略图
     ② 写提示词 Input.insertText           → textarea.value 正确
     ③ 提交     Input.dispatchKeyEvent(Enter) → 输入框清空 + WS 帧增加
     ④ 提结果   <video> 的 blob → 页面内 fetch → base64 → mp4
                （实测拿到 1632×544 / 10 秒 / 5.6MB 原片，不是 480×480 预览）

   结果识别（不会抓历史）：
     选择器   [data-testid="hatch-chat-attachment-presentation-video"] video
     判断     提交前记录所有 src，之后只认「src 不在旧集合里 且 videoWidth>0」
              blob 的 uuid 每次创建都是新的，同会话内稳定 → 天然唯一
   ═══════════════════════════════════════════════════════════════════════════ */

const fs = require('fs');
const path = require('path');

const SEL_VIDEO = '[data-testid="hatch-chat-attachment-presentation-video"] video';

const CODE_LIST_VIDEO = `JSON.stringify(Array.prototype.slice.call(document.querySelectorAll('${SEL_VIDEO}')).map(function(v){
  return { src: String(v.src || ''), w: Number(v.videoWidth) || 0, h: Number(v.videoHeight) || 0, dur: Number(v.duration) || 0 };
}))`;

const CODE_LIST_VIDEO_SRC = `JSON.stringify(Array.prototype.slice.call(document.querySelectorAll('${SEL_VIDEO}')).map(function(v){ return String(v.src || ''); }))`;

const CODE_READY = `(function(){
  try {
    var ta = document.querySelector('textarea');
    var fi = document.querySelector('input[type=file]');
    return JSON.stringify({ ok: !!ta, hasFileInput: !!fi, title: String(document.title || '') });
  } catch (e) { return JSON.stringify({ ok: false }); }
})()`;

/**
 * 统一发 CDP 命令（走 webContents.debugger，不需要端口）
 * deps = { sendCommand(win, method, params) }
 */
async function sc(deps, win, method, params) {
  return await deps.sendCommand(win, method, params || {});
}

/** 读页面里所有结果视频的 src（建立「历史快照」） */
async function museSnapshot(deps, win) {
  try {
    const raw = await sc(deps, win, 'Runtime.evaluate', {
      expression: CODE_LIST_VIDEO_SRC, returnByValue: true, awaitPromise: false
    });
    /* Electron 的 sendCommand 已解一层：raw.result 就是 CDP 的 result */
    const v = (raw && raw['result']) ? raw['result']['value'] : null;
    const arr = JSON.parse(String(v || '[]'));
    return Array.isArray(arr) ? arr.filter(Boolean) : [];
  } catch (e) {
    return [];
  }
}

/**
 * 拿页面里 file input 的 **objectId**（不是 nodeId）
 * ⚠️ 2026-11-18 实测：DOM.getDocument + DOM.querySelector 在 webContents.debugger
 *    这套下拿不到（日志「找不到 file input，附件跳过」），而 Runtime.evaluate
 *    返回 objectId 是稳的（项目里 pageEvalObject 用的就是这条路）。
 *    拿不到就返回空串，调用方会跳过附件但继续提交文字。
 */
async function findFileInputObjectId(deps, win) {
  try {
    const r = await sc(deps, win, 'Runtime.evaluate', {
      expression: "document.querySelector('input[type=file]')",
      returnByValue: false,
      awaitPromise: false
    });
    /* ⚠️ 2026-11-18 实测（诊断脚本 diag-muse-fileinput 的输出）：
       Electron 的 webContents.debugger.sendCommand 已经把 CDP 的响应解了一层 ——
       返回是 { result: { subtype:'node', objectId:'83230297713136821.1.1' } }，
       不是 { result: { result: {...} } }。
       原来是 r.result.result → 永远 undefined → 日志「页面里没有 input[type=file]」。
       项目里 pageEvalObject 用的就是 r.result，照它写。 */
    const res = (r && r['result']) ? r['result'] : null;
    if (!res) return '';
    if (res['subtype'] === 'null' || !res['objectId']) return '';
    return String(res['objectId']);
  } catch (e) {
    return '';
  }
}

/** 兼容旧名字（有的地方可能还引用） */
async function findFileInputNodeId(deps, win) {
  return findFileInputObjectId(deps, win);
}

/**
 * 提交一条 muse 生成任务
 * deps = { sendCommand, pageEval, wait, logLine }
 */
async function submitViaMuse(win, opt, deps) {
  const prompt = String((opt && opt.prompt) || '').trim();
  const attachments = Array.isArray(opt && opt.attachments) ? opt.attachments.filter(Boolean) : [];
  const logLine = deps.logLine || function () { };
  const wait = deps.wait || (ms => new Promise(r => setTimeout(r, ms)));
  const pageEval = deps.pageEval;

  if (!win) return { ok: false, reason: 'muse 窗口没打开' };
  if (!prompt && !attachments.length) return { ok: false, reason: '既没有提示词也没有图' };

  /* ① 页面就绪 */
  let ready = null;
  for (let i = 0; i < 30; i++) {
    try {
      const raw = await pageEval(win, 'return ' + CODE_READY);
      ready = JSON.parse(String(raw || '{}'));
      if (ready && ready.ok) break;
    } catch (e) { }
    await wait(1000);
  }
  if (!ready || !ready.ok) return { ok: false, reason: 'muse 页面没就绪（找不到输入框）' };
  logLine('muse：页面就绪（' + String(ready.title || '') + '）');

  /* ② 历史快照
     ⚠️ 2026-11-18 实测（用户这单抓到历史视频，提交后 1 秒就"出片"）：
        刚导航过来的页面还没渲染完，这时候记基线会得到 0 条；
        等我们填完词、按了回车，页面才把历史视频渲染出来 → 全被当成"新视频"。
        所以必须先等「视频数量连续 3 次不变」再记基线，最多等 15 秒。 */
  let baseline = [];
  {
    let lastCount = -1, stableRounds = 0;
    for (let i = 0; i < 15; i++) {
      const snap = await museSnapshot(deps, win);
      if (snap.length === lastCount && snap.length > 0) {
        stableRounds++;
        if (stableRounds >= 3) { baseline = snap; break; }
      } else {
        stableRounds = 0;
        lastCount = snap.length;
        baseline = snap;
      }
      await wait(1000);
    }
    if (!baseline.length) baseline = await museSnapshot(deps, win);
  }
  logLine('muse：提交前页面已有 ' + baseline.length + ' 条视频（等页面稳定后记录，之后只认新出现的）');

  /* ③ 上传图 —— 用 DOM.setFileInputFiles；**不要点「附加文件」按钮**（会弹系统文件框） */
  if (attachments.length) {
    for (const file of attachments.slice(0, 4)) {
      try {
        if (!file || !fs.existsSync(file)) { logLine('muse：附件不存在，跳过 ' + String(file)); continue; }
        const objectId = await findFileInputObjectId(deps, win);
        if (!objectId) {
          logLine('muse：页面里没有 input[type=file]（附件跳过，文字照发）');
          break;
        }
        await sc(deps, win, 'DOM.setFileInputFiles', { objectId: objectId, files: [file] });
        logLine('muse：已塞入附件 ' + path.basename(file) + '（' + Math.round(fs.statSync(file).size / 1024) + 'KB）');
        await wait(2500);
      } catch (e) {
        logLine('muse：附件塞入失败 ' + String((e && e.message) || e));
      }
    }
    await wait(2500);
  }

  /* ④ 聚焦 + 写提示词 */
  try {
    const posRaw = await pageEval(win, `(function(){
      var ta = document.querySelector('textarea');
      if (!ta) return 'null';
      ta.focus();
      var r = ta.getBoundingClientRect();
      return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) });
    })()`);
    if (posRaw && posRaw !== 'null') {
      const pos = JSON.parse(posRaw);
      await sc(deps, win, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
      await sc(deps, win, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
      await wait(350);
    }
  } catch (e) { }

  try {
    await sc(deps, win, 'Input.insertText', { text: prompt });
    await wait(800);
    const nowVal = String(await pageEval(win, 'return (document.querySelector("textarea")||{}).value || ""'));
    if (nowVal.indexOf(prompt.slice(0, 8)) < 0) {
      return { ok: false, reason: '写不进输入框（现在的内容：' + nowVal.slice(0, 30) + '）' };
    }
    logLine('muse：提示词已写入（' + prompt.length + ' 字）');
  } catch (e) {
    return { ok: false, reason: '写提示词失败：' + String((e && e.message) || e) };
  }

  /* ⑤ 回车提交 */
  try {
    const before = await museSnapshot(deps, win);
    await sc(deps, win, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await sc(deps, win, 'Input.dispatchKeyEvent', { type: 'char', text: '\r', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await sc(deps, win, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
    await wait(3000);

    const after = String(await pageEval(win, 'return (document.querySelector("textarea")||{}).value || ""'));
    const nowList = await museSnapshot(deps, win);
    const cleared = String(after).trim() === '';
    logLine('muse：提交后输入框' + (cleared ? '已清空（发出去了）' : '还有残留「' + String(after).slice(0, 20) + '」')
      + '｜视频数 ' + before.length + ' → ' + nowList.length);

    if (!cleared) return { ok: false, reason: '回车没发出去（输入框还有内容）' };

    return { ok: true, protocol: true, site: 'muse', baseline };
  } catch (e) {
    return { ok: false, reason: '回车提交失败：' + String((e && e.message) || e) };
  }
}

/**
 * 等 muse 出片
 * @returns { kind:'result'|'timeout'|'cancelled', url?, w?, h?, dur? }
 */
async function awaitMuseOutcome(win, baseline, opt, deps) {
  const logLine = deps.logLine || function () { };
  const wait = deps.wait || (ms => new Promise(r => setTimeout(r, ms)));
  const isCancelled = deps.isCancelled;

  const timeoutMs = Number((opt && opt.timeoutMs) || 20 * 60 * 1000);
  const pollMs = 5000;
  const t0 = Date.now();
  const base = new Set((baseline || []).filter(Boolean));
  let lastLog = 0;

  while (Date.now() - t0 < timeoutMs) {
    if (isCancelled && isCancelled()) return { kind: 'cancelled' };

    let list = [];
    try {
      const raw = await sc(deps, win, 'Runtime.evaluate', {
        expression: CODE_LIST_VIDEO, returnByValue: true, awaitPromise: false
      });
      const v = (raw && raw['result']) ? raw['result']['value'] : null;
      list = JSON.parse(String(v || '[]'));
    } catch (e) {
      list = [];
    }

    if (Array.isArray(list)) {
      const fresh = list.filter(v => v && v.src && !base.has(v.src) && Number(v.w) > 0);
      if (fresh.length) {
        const hit = fresh[fresh.length - 1];
        logLine('muse：发现新视频 ' + hit.w + 'x' + hit.h + '｜' + Math.round(hit.dur) + ' 秒（历史 ' + base.size + ' 条已排除）');
        return { kind: 'result', url: hit.src, w: hit.w, h: hit.h, dur: hit.dur, all: fresh };
      }
      const elapsed = Math.round((Date.now() - t0) / 1000);
      if (elapsed - lastLog >= 60) {
        lastLog = elapsed;
        logLine('muse：等出片中（已等 ' + elapsed + ' 秒，页面共 ' + list.length + ' 条视频，其中历史 ' + base.size + ' 条）');
      }
    }
    await wait(pollMs);
  }
  return { kind: 'timeout' };
}

/** 把某个 blob 视频读出来存成 mp4 */
async function extractMuseVideo(deps, win, blobUrl, outDir, nameHint) {
  try {
    const code = `(async () => {
      try {
        var r = await fetch(${JSON.stringify(String(blobUrl))});
        var buf = await r.arrayBuffer();
        var bytes = new Uint8Array(buf);
        var chunk = 8192, bin = '';
        for (var i = 0; i < bytes.length; i += chunk) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
        }
        return btoa(bin);
      } catch (e) { return 'ERR:' + e.message; }
    })()`;

    const raw = await sc(deps, win, 'Runtime.evaluate', {
      expression: code, returnByValue: true, awaitPromise: true
    });
    const s = String(((raw && raw['result']) ? raw['result']['value'] : '') || '');
    if (!s || s.indexOf('ERR:') === 0 || s.length < 100) {
      return { ok: false, reason: String(s || '取不到 blob').slice(0, 120) };
    }
    const buf = Buffer.from(s, 'base64');
    if (!buf || buf.length < 5000) return { ok: false, reason: '数据太小（' + (buf ? buf.length : 0) + ' 字节）' };

    fs.mkdirSync(outDir, { recursive: true });
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const name = (nameHint || 'muse') + '-' + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
    const file = path.join(outDir, name + '.mp4');
    fs.writeFileSync(file, buf);
    return { ok: true, file, bytes: buf.length };
  } catch (e) {
    return { ok: false, reason: '提取异常：' + String((e && e.message) || e) };
  }
}

module.exports = {
  SEL_VIDEO,
  museSnapshot,
  findFileInputObjectId,
  findFileInputNodeId,
  submitViaMuse,
  awaitMuseOutcome,
  extractMuseVideo,
  CODE_READY
};
