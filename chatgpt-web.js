'use strict';
/* ═══════════════════════════════════════════════════════════════════════
   chatgpt-web.js —— ChatGPT 网页版「反代」：登录一次，用账号额度对话
     思路：
       ① 开一个独立分区的 Edge/WebView2 窗口 → chatgpt.com，用户自己登录
       ② 在页面上下文里读 /api/auth/session 拿 accessToken
       ③ 在页面上下文里 POST /backend-api/conversation（同源、带 cookie、带 Bearer）
       ④ 解析 SSE 增量，拼成 OpenAI 形状返回给 agent
     注意：ChatGPT 网页可能要求 sentinel/PoW token，先探针确认
   ═══════════════════════════════════════════════════════════════════════ */

let _win = null;

function ensureWindow(BrowserWindow, sessionPartition) {
  if (_win && !_win.isDestroyed()) return _win;
  _win = new BrowserWindow({
    width: 1100,
    height: 820,
    title: 'ChatGPT 登录（agent 反代用）',
    webPreferences: {
      partition: sessionPartition || 'persist:agent-chatgpt',
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  _win.loadURL('https://chatgpt.com/');
  _win.on('closed', () => { _win = null; });
  return _win;
}

async function pageEval(win, code) {
  try {
    const r = await win.webContents.executeJavaScript('(async () => { ' + code + ' })()', true);
    return r;
  } catch (e) {
    return { error: String((e && e.message) || e) };
  }
}

/* 状态：登录了没、有没有 token */
async function status(win) {
  const out = await pageEval(win, `
    try {
      const r = await fetch('/api/auth/session', { credentials: 'include' });
      const j = await r.json();
      return { ok: true, status: r.status, email: (j.user && j.user.email) || '', hasToken: !!j.accessToken, plan: (j.account && j.account.planType) || '' };
    } catch (e) { return { ok: false, error: String(e && e.message) }; }
  `);
  return out;
}

/* 探针：发一句最短的话，看接口要不要 sentinel */
async function probe(win) {
  const out = await pageEval(win, `
    try {
      const s = await (await fetch('/api/auth/session', { credentials: 'include' })).json();
      const token = s.accessToken || '';
      if (!token) return { ok: false, step: 'token', message: '没登录（拿不到 accessToken）' };

      const body = {
        action: 'next',
        messages: [{
          id: 'a1b2c3d4-' + Date.now(),
          author: { role: 'user' },
          content: { content_type: 'text', parts: ['只回两个字：能通'] },
          metadata: {}
        }],
        parent_message_id: 'client-created-root',
        model: 'auto',
        timezone_offset_min: -480,
        history_and_training_disabled: true,
        conversation_mode: { kind: 'primary_assistant' },
        force_paragen: false,
        force_paragen_model_slug: '',
        force_null_paragen_model_slug: true,
        force_rate_limit: false,
        suggestions: [],
        websocket_request_id: 'req-' + Date.now()
      };

      const r = await fetch('/backend-api/conversation', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token
        },
        body: JSON.stringify(body)
      });
      const txt = await r.text();
      return { ok: r.ok, status: r.status, head: txt.slice(0, 400) };
    } catch (e) { return { ok: false, error: String(e && e.message) }; }
  `);
  return out;
}

/* 真正对话：解析 SSE，拼出完整回复 */
async function chat(win, prompt, model) {
  const out = await pageEval(win, `
    try {
      const s = await (await fetch('/api/auth/session', { credentials: 'include' })).json();
      const token = s.accessToken || '';
      if (!token) return { ok: false, reason: '没登录' };

      const body = {
        action: 'next',
        messages: [{
          id: crypto.randomUUID(),
          author: { role: 'user' },
          content: { content_type: 'text', parts: [${JSON.stringify(String(prompt || ''))}] },
          metadata: {}
        }],
        parent_message_id: 'client-created-root',
        model: ${JSON.stringify(String(model || 'auto'))},
        timezone_offset_min: -480,
        history_and_training_disabled: true,
        conversation_mode: { kind: 'primary_assistant' },
        force_paragen: false,
        force_paragen_model_slug: '',
        force_null_paragen_model_slug: true,
        force_rate_limit: false,
        suggestions: [],
        websocket_request_id: 'req-' + Date.now()
      };

      const r = await fetch('/backend-api/conversation', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
        body: JSON.stringify(body)
      });
      if (!r.ok) return { ok: false, status: r.status, reason: (await r.text()).slice(0, 300) };
      if (!r.body || !r.body.getReader) return { ok: false, reason: '这条链路不支持流式读取' };

      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '', text = '', raw = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        raw += buf.length < 20000 ? buf : '';
        const parts = buf.split('\\n\\n');
        buf = parts.pop();
        for (const p of parts) {
          const line = p.split('\\n').find(x => x.indexOf('data:') === 0);
          if (!line) continue;
          const payload = line.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const j = JSON.parse(payload);
            const mm = (j.message || {});
            const c = mm.content || {};
            const ps = c.parts || [];
            if (ps.length && typeof ps[0] === 'string') text = ps.join('');
          } catch (e) { }
        }
      }
      return { ok: true, text: text };
    } catch (e) { return { ok: false, error: String(e && e.message) }; }
  `);
  return out;
}

module.exports = { ensureWindow, status, probe, chat, pageEval };
