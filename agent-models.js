'use strict';
/* ═══════════════════════════════════════════════════════════════════════
   agent-models.js —— agent 面板的多厂商模型适配层
     · DeepSeek / OpenAI / Google(Gemini) / Anthropic(Claude) / 自定义
     · 统一出入参：都是 OpenAI 形状的 {choices:[{message,finish_reason}]}
     · 思考强度：reasoning_effort（OpenAI/Gemini 直传）、thinking budget（Claude）
   ═══════════════════════════════════════════════════════════════════════ */

const https = require('https');
const http = require('http');
const { URL } = require('url');

const PROVIDERS = {   /* MODELS_2026：按 2026-12 官方文档更新；过时了可点「刷新列表」从接口拉 */
  deepseek: {
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    kind: 'openai',
    models: [   /* 实测 /models 只返回这两个，别的名字会被拒 */
      { id: 'deepseek-v4-pro', label: 'deepseek-v4-pro（旗舰·会思考）', reasoning: true },
      { id: 'deepseek-flash', label: 'deepseek-flash（快/便宜）', reasoning: true }
    ]
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    kind: 'openai',
    models: [   /* GPT62_SOL：2026-11-17 发布 GPT-6.2 Astra / Sol */
      { id: 'gpt-6.2-astra', label: 'gpt-6.2-astra（旗舰·1M上下文）', reasoning: true },
      { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol（同代另一版）', reasoning: true },
      { id: 'gpt-6.2', label: 'gpt-6.2', reasoning: true },
      { id: 'gpt-6.2-mini', label: 'gpt-6.2-mini（便宜）', reasoning: false },
      { id: 'gpt-6-astra', label: 'gpt-6-astra（上一代）', reasoning: true },
      { id: 'gpt-6', label: 'gpt-6（上一代）', reasoning: true },
      { id: 'gpt-live-1.1', label: 'gpt-live-1.1', reasoning: false },
      { id: 'gpt-5.5', label: 'gpt-5.5（老）', reasoning: true }
    ]
  },
  google: {
    label: 'Google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    kind: 'openai',
    models: [
      { id: 'gemini-4-neon', label: 'gemini-4-neon（旗舰）', reasoning: true },
      { id: 'gemini-4-pro', label: 'gemini-4-pro', reasoning: true },
      { id: 'gemini-4-live', label: 'gemini-4-live', reasoning: false },
      { id: 'gemini-3.1-pro', label: 'gemini-3.1-pro', reasoning: true },
      { id: 'gemini-3-pro', label: 'gemini-3-pro', reasoning: true },
      { id: 'gemini-3-flash', label: 'gemini-3-flash（快）', reasoning: false }
    ]
  },
  anthropic: {
    label: 'Claude',
    baseUrl: 'https://api.anthropic.com/v1',
    kind: 'anthropic',
    models: [
      { id: 'claude-fable-5-2', label: 'claude-fable-5-2（旗舰）', reasoning: true },
      { id: 'claude-mythos-5-2', label: 'claude-mythos-5-2', reasoning: true },
      { id: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5', reasoning: true },
      { id: 'claude-haiku-5-5', label: 'claude-haiku-5-5（快）', reasoning: false },
      { id: 'claude-opus-4-6', label: 'claude-opus-4-6（老）', reasoning: true },
      { id: 'claude-sonnet-4-5', label: 'claude-sonnet-4-5（老）', reasoning: true }
    ]
  },
  /* MULTI_CUSTOM：自定义 4 个槽，各存各的地址与 key（互不覆盖） */
  custom: { label: '自定义 A', baseUrl: '', kind: 'openai', models: [] },
  custom2: { label: '自定义 B', baseUrl: '', kind: 'openai', models: [] },
  custom3: { label: '自定义 C', baseUrl: '', kind: 'openai', models: [] },
  custom4: { label: '自定义 D', baseUrl: '', kind: 'openai', models: [] }
};

/* 从服务端拉真实模型列表（OpenAI 兼容的 /models；Anthropic 的 /models） */
async function listModels(opt) {
  const o = opt || {};
  const prov = PROVIDERS[o.provider] || PROVIDERS.custom;
  const base = String(o.baseUrl || prov.baseUrl || '').replace(/\/+$/, '');
  if (!base) return { ok: false, reason: '没有接口地址' };
  if (!o.apiKey) return { ok: false, reason: '没有 API Key' };

  const isAnthropic = prov.kind === 'anthropic' || /anthropic\.com/.test(base);
  const url = isAnthropic
    ? (/\/models$/.test(base) ? base : base.replace(/\/v1$/, '') + '/v1/models')
    : (/\/models$/.test(base) ? base : base + '/models');

  const headers = isAnthropic
    ? { 'x-api-key': o.apiKey, 'anthropic-version': '2023-06-01' }
    : { 'Authorization': 'Bearer ' + o.apiKey };

  return await new Promise(resolve => {
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ ok: false, reason: '地址不合法' }); }
    const mod = u.protocol === 'https:' ? require('https') : require('http');
    const req = mod.request({
      hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + (u.search || ''), method: 'GET', headers: headers
    }, r => {
      let d = '';
      r.on('data', c => d += c);
      r.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) { }
        if (!j) return resolve({ ok: false, reason: 'HTTP ' + r.statusCode });
        const arr = j.data || j.models || [];
        const ids = arr.map(x => String(x.id || x.name || '')).filter(Boolean);
        if (!ids.length) return resolve({ ok: false, reason: '接口没返回模型列表（' + r.statusCode + '）' });
        resolve({ ok: true, models: ids });
      });
    });
    req.on('error', e => resolve({ ok: false, reason: String((e && e.code) || (e && e.message)) }));
    req.setTimeout(20000, () => { try { req.destroy(); } catch (e) { } resolve({ ok: false, reason: '超时' }); });
    req.end();
  });
}

function providerList() {
  return Object.keys(PROVIDERS).map(k => ({
    id: k,
    label: PROVIDERS[k].label,
    baseUrl: PROVIDERS[k].baseUrl,
    kind: PROVIDERS[k].kind,
    models: PROVIDERS[k].models
  }));
}

/* ── 通用 HTTP JSON ── */
function post(urlStr, headers, bodyObj, timeoutMs) {
  return new Promise(resolve => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return resolve({ ok: false, reason: '地址不合法' }); }
    const buf = Buffer.from(JSON.stringify(bodyObj));
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({
      hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + (u.search || ''), method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': buf.length }, headers || {})
    }, r => {
      let d = '';
      r.on('data', c => d += c);
      r.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) { }
        if (!j) return resolve({ ok: false, reason: 'HTTP ' + r.statusCode + '：' + String(d).slice(0, 200) });
        if (j.error) return resolve({ ok: false, reason: String(j.error.message || JSON.stringify(j.error)).slice(0, 240) });
        resolve({ ok: true, json: j, status: r.statusCode });
      });
    });
    req.on('error', e => resolve({ ok: false, reason: '网络错误：' + ((e && e.code) || (e && e.message)) }));
    req.setTimeout(timeoutMs || 90000, () => { try { req.destroy(); } catch (e) { } resolve({ ok: false, reason: '请求超时' }); });
    req.write(buf); req.end();
  });
}

/* ── Anthropic 转换 ── */
function toAnthropic(messages, tools, model, reasoning) {
  const sys = [];
  const conv = [];
  (messages || []).forEach(m => {
    if (m.role === 'system') { sys.push(String(m.content || '')); return; }
    if (m.role === 'tool') {
      conv.push({ role: 'user', content: [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: String(m.content || '') }] });
      return;
    }
    if (m.role === 'assistant') {
      const blocks = [];
      if (m.content) blocks.push({ type: 'text', text: String(m.content) });
      (m.tool_calls || []).forEach(tc => {
        let input = {};
        try { input = JSON.parse(tc.function.arguments || '{}'); } catch (e) { }
        blocks.push({ type: 'tool_use', id: tc.id, name: tc.function.name, input: input });
      });
      if (!blocks.length) return;
      conv.push({ role: 'assistant', content: blocks });
      return;
    }
    conv.push({ role: 'user', content: [{ type: 'text', text: String(m.content || '') }] });
  });

  const body = {
    model: model,
    max_tokens: 4096,
    messages: conv
  };
  if (sys.length) body.system = sys.join('\n\n');
  if (Array.isArray(tools) && tools.length) {
    body.tools = tools.map(t => ({
      name: t.function.name,
      description: t.function.description || '',
      input_schema: t.function.parameters || { type: 'object', properties: {} }
    }));
  }
  /* 思考强度：Claude 用 thinking budget（只有支持思考的模型能带，先给出预算） */
  if (reasoning && reasoning !== 'off') {
    const budget = reasoning === 'high' ? 6000 : (reasoning === 'low' ? 1024 : 3000);
    body.thinking = { type: 'enabled', budget_tokens: budget };
    body.max_tokens = Math.max(body.max_tokens, budget + 2048);
  }
  return body;
}

function fromAnthropic(json) {
  const blocks = (json && json.content) || [];
  let text = '';
  const toolCalls = [];
  blocks.forEach(b => {
    if (b.type === 'text') text += b.text || '';
    if (b.type === 'tool_use') {
      toolCalls.push({
        id: b.id,
        type: 'function',
        function: { name: b.name, arguments: JSON.stringify(b.input || {}) }
      });
    }
  });
  const msg = { role: 'assistant', content: text };
  if (toolCalls.length) msg.tool_calls = toolCalls;
  const finish = toolCalls.length ? 'tool_calls' : (json && json.stop_reason === 'max_tokens' ? 'length' : 'stop');
  return { choices: [{ message: msg, finish_reason: finish }] };
}

/* ── 统一入口 ── */
async function chat(opt) {
  const o = opt || {};
  const prov = PROVIDERS[o.provider] || PROVIDERS.custom;
  const base = String(o.baseUrl || prov.baseUrl || '').replace(/\/+$/, '');
  if (!base) return { ok: false, reason: '没有接口地址' };
  if (!o.apiKey) return { ok: false, reason: '没有 API Key' };

  const reasoning = String(o.reasoning || 'off');

  if (prov.kind === 'anthropic' || /anthropic\.com/.test(base)) {
    const url = /\/messages$/.test(base) ? base : base.replace(/\/v1$/, '') + '/v1/messages';
    const body = toAnthropic(o.messages, o.tools, o.model, reasoning);
    const r = await post(url, {
      'x-api-key': o.apiKey,
      'anthropic-version': '2023-06-01'
    }, body, o.timeoutMs);
    if (!r.ok) return r;
    return { ok: true, json: fromAnthropic(r.json) };
  }

  /* OpenAI 兼容（DeepSeek / OpenAI / Gemini / 自定义） */
  const url = /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
  const body = {
    model: o.model,
    temperature: Number(o.temperature) || 0.4,
    messages: o.messages || []
  };
  if (Array.isArray(o.tools) && o.tools.length) { body.tools = o.tools; body.tool_choice = o.tool_choice || 'auto'; }
  if (reasoning && reasoning !== 'off') {
    /* o 系列 / gemini 用 reasoning_effort；不认识该字段的服务会忽略 */
    body.reasoning_effort = reasoning === 'high' ? 'high' : (reasoning === 'low' ? 'low' : 'medium');
    delete body.temperature;
  }
  const r = await post(url, { 'Authorization': 'Bearer ' + o.apiKey }, body, o.timeoutMs);
  if (!r.ok) return r;
  return { ok: true, json: r.json };
}

module.exports = { PROVIDERS, providerList, chat, listModels };
