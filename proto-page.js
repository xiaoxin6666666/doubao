











function parseSSERaw(r) {
  const all = String(r.raw || '');
  r.chars = all.length;
  const evs = all.match(/event:\s*(\w+)/g) || [];
  evs.forEach(e3 => {
    const nm = e3.replace(/event:\s*/, '');
    if (r.events.indexOf(nm) < 0) r.events.push(nm);
  });
  
  const an = all.match(/"agent_name":"([^"]+)"/);
  const ps = all.match(/"agent_psm":"([^"]+)"/);
  const uc = all.match(/"use_creation":"(\d)"/);
  if ((an && /Creation/i.test(an[1])) || (ps && /agent\.creation/.test(ps[1])) || (uc && uc[1] === '1')) {
    r.creation = { agent_name: an ? an[1] : '', agent_psm: ps ? ps[1] : '', use_creation: uc ? uc[1] : '' };
  }
  
  const segs = all.split('event: CHUNK_DELTA');
  if (segs.length > 1) {
    segs.slice(1).forEach(sg => {
      const mt = sg.match(/data:\s*\{"text":"((?:[^"\\]|\\.)*)"/);
      if (!mt) return;
      try {
        const vv = JSON.parse('{"t":"' + mt[1] + '"}').t;
        if (vv && r.reply.length < 12000) r.reply += vv;
      } catch (e) { }
    });
  }
  
  if (!String(r.reply || '').trim()) {
    const bm = all.match(/"brief"\s*:\s*"((?:[^"\\]|\\.)*)"/);
    if (bm) {
      try {
        const bv = JSON.parse('{"t":"' + bm[1] + '"}').t;
        if (bv) { r.reply = bv; r.fromBrief = true; }
      } catch (e) { }
    }
  }
  
  try {
    const scSegs = all.split('event: STREAM_CHUNK');
    if (scSegs.length > 1) {
      scSegs.slice(1).forEach(sc => {
        const tts = sc.match(/"tts_content"\s*:\s*"((?:[^"\\]|\\.)*)"/);
        if (tts) {
          try {
            const tv = JSON.parse('{"t":"' + tts[1] + '"}').t;
            if (tv) r.assistant += tv;
          } catch (e) { }
        }
        const blk = sc.match(/"text_block"\s*:\s*\{\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"/);
        if (blk) {
          try {
            const bv2 = JSON.parse('{"t":"' + blk[1] + '"}').t;
            if (bv2 && r.reply.indexOf(bv2) < 0) r.reply += bv2;
          } catch (e) { }
        }
      });
    }
  } catch (e) { }
  
  const cv = all.match(/"ack_client_meta":\{"conversation_id":"([0-9]+)"/);
  if (cv) r.conv = cv[1];
  
  const vm = all.match(/"vid"\s*:\s*"(v0[0-9A-Za-z_-]+)"/);
  if (vm) r.vid = vm[1];
  
  
  
  
  
  
  
  
  if (!r.tool) {
    const tc = all.match(/"(image_to_video|text_to_video|video_generation|video_gen)"/);
    if (tc) r.tool = tc[1];
  }
  if (!r.fallback) {
    const fm = all.match(/"(https?:\\?\/\\?\/[^"\\]*?(?:get_play_info|play_info|media_play)[^"\\]*)"/);
    if (fm) r.fallback = fm[1].replace(/\\\//g, '/');
  }
  {
    const em = all.match(/"error_code"\s*:\s*(-?\d+)[^}]*?"error_msg"\s*:\s*"([^"]*)"/);
    const em2 = all.match(/"error_code"\s*:\s*(-?\d+)/);
    if (em) r.error = em[1] + ' ' + em[2];
    else if (em2) r.error = em2[1];
    
    if (/shark_admin|"type"\s*:\s*"verify"/.test(all) && r.error) r.error += ' verify';
  }
  return r;
}






async function protocolPostViaPage(pageEval, wait, logLine, win, url, body, maxSeconds, returnOnVideoToolStart = false) {
  const r = {
    status: 0, chars: 0, events: [], reply: '', assistant: '', vid: '',
    fallback: '', tool: '', error: null, raw: '', ms: 0, conv: '', creation: null, fromBrief: false
  };
  if (!win) { r.error = 'no-window'; return r; }
  const t0 = Date.now();
  
  
  /* 普通协议仍维持 90 秒上限：豆包常在 SSE_REPLY_END 后不主动关流。
     新方法2不同：创作技能会在同一条长流内先读 SKILL、再调 image_to_video，
     真正的出片可能几分钟后才返回。此处只等到“视频工具已启动”就交还主流程，
     浏览器里的原始 fetch 继续跑，结果仍由既有页面钩子采集。 */
  const maxMs = returnOnVideoToolStart
    ? Math.max(Number(maxSeconds) || 60, 240) * 1000
    : Math.min(Number(maxSeconds) || 60, 90) * 1000;
  const urlJs = JSON.stringify(String(url));
  const bodyJs = JSON.stringify(String(body));
  
  
  
  
  const key = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const keyJs = JSON.stringify(key);

  const script = [
    '(async () => {',
    '  window.__huabuSSE = window.__huabuSSE || {}; const KEY = ' + keyJs + '; window.__huabuSSE[KEY] = { done: false, text: "", err: "", status: 0 };',
    '  try {',
    '    const resp = await fetch(' + urlJs + ', {',
    '      method: "POST",',
    '      headers: { "content-type": "application/json", "accept": "text/event-stream" },',
    '      body: ' + bodyJs + ',',
    '      credentials: "include",',
    '      mode: "cors"',
    '    });',
    '    window.__huabuSSE[KEY].status = resp.status;',
    '    const rd = resp.body && resp.body.getReader ? resp.body.getReader() : null;',
    '    if (!rd) {',
    '      window.__huabuSSE[KEY].text = await resp.text();',
    '    } else {',
    '      const dec = new TextDecoder();',
    '      let buf = "";',
    '      for (;;) {',
    '        const { done, value } = await rd.read();',
    '        if (done) break;',
    '        buf += dec.decode(value, { stream: true });',
    '        window.__huabuSSE[KEY].text = buf;',
    '        // ★ 2026-10-18 修复卡死：豆包发完 SSE_REPLY_END 后**不关连接**，',
    '        //   rd.read() 会一直挂着 → 主进程只能等满超时（实测卡 240 秒）。',
    '        //   看到结束标记就当结束，立刻放开 reader。',
    '        if (buf.indexOf("event: SSE_REPLY_END") >= 0) { try { rd.cancel(); } catch (e) { } break; }',
    '      }',
    '    }',
    '  } catch (e) {',
    '    window.__huabuSSE[KEY].err = String((e && e.message) || e);',
    '  }',
    '  window.__huabuSSE[KEY].done = true;',
    '})();',
    'return "started";'
  ].join('\n');

  let ok = null;
  try { ok = await pageEval(win, script); } catch (e) { ok = 'fail'; }
  if (ok === 'fail') { r.error = 'page-fetch-fail'; return r; }

  let last = '';
  for (;;) {
    await wait(700);
    let obj = null;
    try {
      const st = await pageEval(win, 'return JSON.stringify((window.__huabuSSE && window.__huabuSSE[' + JSON.stringify(key) + ']) || null)');
      obj = st ? JSON.parse(st) : null;
    } catch (e) { obj = null; }
    if (obj) {
      last = String(obj.text || '');
      if (obj.status) r.status = Number(obj.status);
      if (obj.err) { r.error = String(obj.err); break; }
      if (obj.done) break;

      // 新方法2的铁证：豆包已经实际调用视频工具且处于运行状态。
      // 不再错误等到整条工具流收尾而被 90 秒/长流超时判失败。
      if (returnOnVideoToolStart && /"tool_name"\s*:\s*"(?:image_to_video|text_to_video|video_generation|video_gen)"/.test(last)
        && /"status"\s*:\s*4\b/.test(last)) {
        r.toolStarted = true;
        logLine('新方法2：已确认豆包启动视频工具，交由页面继续生成并等待回传');
        break;
      }
      
      if (last.indexOf('event: SSE_REPLY_END') >= 0) { try { await pageEval(win, 'window.__huabuSSE && window.__huabuSSE[' + JSON.stringify(key) + '] && (window.__huabuSSE[' + JSON.stringify(key) + '].done = true); return "ok";'); } catch (e) { } break; }
    }
    if (Date.now() - t0 > maxMs) { r.error = r.error || 'timeout'; break; }
  }
  r.raw = last;
  r.ms = Date.now() - t0;
  parseSSERaw(r);
  if (r.fromBrief) logLine('协议提交：回复文本取自 brief（这段流没有 CHUNK_DELTA）');
  return r;
}

module.exports = { protocolPostViaPage, parseSSERaw };
