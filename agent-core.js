'use strict';
/* ═══════════════════════════════════════════════════════════════════════
   agent-core.js —— 对话式 agent 的核心（LLM + 工具调用 + 规则兜底）
   · LLM 走 OpenAI 兼容格式（独立配置，和现有「API 接入」不共用）
   · 工具调用由外部注入 handlers 执行（本文件不碰画布/账号）
   · 硬规则：apply_plan 只建图不跑；run_shots 必须带 confirm=true 才执行
   ═══════════════════════════════════════════════════════════════════════ */

const https = require('https');
const http = require('http');
const { URL } = require('url');
const SA = require('./shot-agent.js');

/* ═══════════ 工具定义（给 LLM 看的） ═══════════ */
function buildTools() {
  return [
    {
      type: 'function',
      function: {
        name: 'plan_from_text',
        description: '把一句话或一段文字拆成分镜列表（只产出计划，不动画布、不花钱）',
        parameters: {
          type: 'object',
          properties: {
            text: { type: 'string', description: '用户原始描述' },
            shotCount: { type: 'integer', description: '期望镜头数，可不填' }
          },
          required: ['text']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'apply_plan',
        description: '把分镜列表建成画布节点和连线（只建图，不提交生成）',
        parameters: {
          type: 'object',
          properties: {
            shots: {
              type: 'array',
              description: '分镜数组',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  kind: { type: 'string', enum: ['video', 'image'] },
                  prompt: { type: 'string' },
                  model: { type: 'string' },
                  ratio: { type: 'string' },
                  duration: { type: 'number' },
                  refs: { type: 'array', items: { type: 'string' } }
                },
                required: ['prompt']
              }
            }
          },
          required: ['shots']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'update_shot',
        description: '修改某一个镜头（改完只把它标脏，不会自动重跑）',
        parameters: {
          type: 'object',
          properties: {
            shotId: { type: 'string' },
            patch: {
              type: 'object',
              properties: {
                prompt: { type: 'string' },
                model: { type: 'string' },
                ratio: { type: 'string' },
                duration: { type: 'number' },
                kind: { type: 'string', enum: ['video', 'image'] }
              }
            }
          },
          required: ['shotId', 'patch']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'run_shots',
        description: '提交生成。confirm 必须为 true 才会真跑（花钱）。不传 shotIds 表示跑所有未完成的',
        parameters: {
          type: 'object',
          properties: {
            shotIds: { type: 'array', items: { type: 'string' } },
            confirm: { type: 'boolean', description: '用户已确认参数，可以花钱' }
          },
          required: ['confirm']
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'retry_failed',
        description: '只重试失败的镜头',
        parameters: { type: 'object', properties: { confirm: { type: 'boolean' } }, required: ['confirm'] }
      }
    },
    {
      type: 'function',
      function: {
        name: 'set_params',
        description: '设置本次执行参数（账号策略/账号/时长/模型/比例/并发数）。这些必须用户确认，不要自己编',
        parameters: {
          type: 'object',
          properties: {
            accountPolicy: { type: 'string', enum: ['rotate', 'auto', 'fixed'] },
            accountId: { type: 'string' },
            duration: { type: 'number' },
            model: { type: 'string' },
            ratio: { type: 'string' },
            concurrency: { type: 'number' }
          }
        }
      }
    },
    {
      type: 'function',
      function: {
        name: 'status',
        description: '查询当前进度：每个镜头的状态、失败原因、已用时间',
        parameters: { type: 'object', properties: {} }
      }
    }
  ];
}

/* ═══════════ LLM 调用（OpenAI 兼容） ═══════════ */
function postJson(baseUrl, apiKey, bodyObj, timeoutMs) {
  return new Promise(resolve => {
    let u;
    try { u = new URL(String(baseUrl).replace(/\/+$/, '') + '/chat/completions'); }
    catch (e) { return resolve({ ok: false, reason: 'baseUrl 不合法: ' + baseUrl }); }

    const body = Buffer.from(JSON.stringify(bodyObj));
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({
      hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': body.length,
        'Authorization': 'Bearer ' + String(apiKey || '')
      }
    }, r => {
      let d = '';
      r.on('data', c => d += c);
      r.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) { }
        if (!j) return resolve({ ok: false, reason: 'HTTP ' + r.statusCode + ' 非 JSON: ' + d.slice(0, 160) });
        if (j.error) return resolve({ ok: false, reason: String(j.error.message || JSON.stringify(j.error)).slice(0, 200) });
        resolve({ ok: true, json: j });
      });
    });
    req.on('error', e => resolve({ ok: false, reason: '网络错误: ' + (e.code || e.message) }));
    req.setTimeout(timeoutMs || 60000, () => { try { req.destroy(); } catch (e) { } resolve({ ok: false, reason: 'timeout' }); });
    req.write(body); req.end();
  });
}

/* ═══════════ 规则兜底（没配 LLM 也能用） ═══════════ */
/**
 * 认这些说法：
 *   「N个镜头…」「拆成N个」「帮我做N个镜头」
 *   「第2个改成…」「第二个镜头改成…」「把s02改成…」
 *   「重跑失败的」「全部重跑」「开始跑」「建图」「时间多长」「多长时间」
 */
function parseRuleIntent(text) {
  const t = String(text || '').trim();
  if (!t) return { intent: 'none' };

  /* 修改某一镜 */
  const mEdit = /(?:第\s*([0-9一二三四五六七八九十]{1,3})\s*个|s(\d{1,2}))[\s\S]{0,6}?(?:改成|换成|改为|修改为)[：:\s]*([\s\S]+)/.exec(t);
  if (mEdit) {
    const idxWord = mEdit[1] || ('s' + mEdit[2]);
    const idx = mEdit[2] ? Number(mEdit[2]) : cnNum(idxWord);
    return { intent: 'update', shotIndex: idx, patch: { prompt: String(mEdit[3] || '').trim() } };
  }

  if (/重跑失败|重试失败|失败的再来|再试一次失败/.test(t)) return { intent: 'retry_failed' };
  if (/全部重跑|全部重新跑|都重跑/.test(t)) return { intent: 'run_all', confirm: /跑|开始|执行/.test(t) };
  if (/^(开始跑|开始|执行|跑吧|提交|开始生成)/.test(t)) return { intent: 'run_all', confirm: true };
  if (/^(建图|先建图|生成节点|搭画布)/.test(t)) return { intent: 'apply_only' };
  if (/进度|跑到哪|怎么样了|状态/.test(t)) return { intent: 'status' };

  const mCount = /(?:拆成|做成|生成|帮我做|要)\s*([0-9一二三四五六七八九十]{1,3})\s*个?\s*(?:镜头|分镜|段)/.exec(t);
  if (mCount || /镜头|分镜/.test(t)) {
    return { intent: 'plan', shotCount: mCount ? cnNum(mCount[1]) : 0, text: t };
  }
  return { intent: 'chat' };
}

function cnNum(s) {
  const m = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10 };
  const t = String(s || '');
  if (/^\d+$/.test(t)) return Number(t);
  if (t.length === 1) return m[t] || 0;
  if (/^十[一二三四五六七八九]$/.test(t)) return 10 + (m[t[1]] || 0);
  if (/^[一二三四五六七八九]十$/.test(t)) return (m[t[0]] || 0) * 10;
  if (/^[一二三四五六七八九]十[一二三四五六七八九]$/.test(t)) return (m[t[0]] || 0) * 10 + (m[t[2]] || 0);
  return Number(t) || 0;
}

/* ═══════════ 系统提示词 ═══════════ */
function systemPrompt(state) {
  const sel = (state && state.selection) || {};
  const shots = (state && state.plan) || [];
  const brief = shots.map(s => s.id + '[' + s.kind + ' ' + (s.duration || 0) + 's ' + (s.model || '') + '] ' + String(s.prompt || '').slice(0, 40)).join('\n');

  return [
    '你是「画布成片助手」，负责把用户的一句话变成画布上的分镜节点并执行生成。',
    '',
    '规则：',
    '1. 拆镜头一律调用 plan_from_text，不要自己发挥。',
    '2. 建图调用 apply_plan；**建图不等于开始生成**，绝不自动 run。',
    '3. 要跑必须先调用 set_params 让用户确认参数，再 run_shots(confirm=true)。',
    '4. 账号策略/账号/时长/模型/比例/并发数这些**必须由用户确认**，用户没说就停下来问，不要自己填。',
    '5. 改镜头只调用 update_shot，改完告诉用户「要重跑哪几个」，不要自动跑。',
    '6. 用户说「重跑失败的」就调 retry_failed(confirm=true)。',
    '7. 回答简短，中文，先说做了什么，再说下一步建议。',
    '',
    '当前执行参数（已确认的）：' + JSON.stringify({
      accountPolicy: sel.accountPolicy || '', accountId: sel.accountId || '',
      duration: sel.duration || '', model: sel.model || '', ratio: sel.ratio || '',
      concurrency: sel.concurrency || ''
    }),
    '',
    '当前分镜：',
    brief || '（还没有分镜）'
  ].join('\n');
}

/* ═══════════ 对话一轮 ═══════════ */
/**
 * @param {object} o
 *   o.text      用户这句话
 *   o.state     { plan:[], selection:{}, nodes:{} }
 *   o.cfg       { baseUrl, apiKey, model, temperature, timeoutMs }  （apiKey 明文，由调用方解密）
 *   o.handlers  { planFromText, applyPlan, updateShot, runShots, retryFailed, setParams, status }
 *   o.history   [{role,content}]
 * @returns { ok, reply, actions:[{tool,args,result}], messages }
 */
async function chatTurn(o) {
  const opt = o || {};
  const state = opt.state || { plan: [], selection: {}, nodes: {} };
  const handlers = opt.handlers || {};
  const text = String(opt.text || '').trim();
  const history = Array.isArray(opt.history) ? opt.history.slice(-20) : [];
  const actions = [];

  /* ① 没有可用 LLM → 纯规则模式 */
  if (!opt.cfg || !opt.cfg.baseUrl || !opt.cfg.apiKey || !opt.cfg.model) {
    return await ruleTurn(text, state, handlers, history);
  }

  /* ② 有 LLM → 工具调用循环 */
  const messages = [{ role: 'system', content: systemPrompt(state) }]
    .concat(history)
    .concat([{ role: 'user', content: text }]);

  const tools = buildTools();
  let lastReply = '';

  for (let round = 0; round < 6; round += 1) {
    const r = await postJson(opt.cfg.baseUrl, opt.cfg.apiKey, {
      model: opt.cfg.model,
      temperature: Number(opt.cfg.temperature) || 0.4,
      messages,
      tools,
      tool_choice: 'auto'
    }, Number(opt.cfg.timeoutMs) || 60000);

    if (!r.ok) {
      /* LLM 挂了 → 退回规则，保证还能用 */
      const fb = await ruleTurn(text, state, handlers, history);
      fb.reply = '（AI 暂时不可用：' + r.reason + '）\n' + fb.reply;
      return fb;
    }

    const msg = (r.json.choices && r.json.choices[0] && r.json.choices[0].message) || {};
    lastReply = String(msg.content || lastReply || '');

    const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (!calls.length) {
      return { ok: true, reply: lastReply || '（没有回复）', actions, messages: messages.concat([{ role: 'assistant', content: lastReply }]) };
    }

    messages.push({ role: 'assistant', content: msg.content || '', tool_calls: calls });

    for (const c of calls) {
      const name = c.function && c.function.name;
      let args = {};
      try { args = JSON.parse((c.function && c.function.arguments) || '{}'); } catch (e) { }
      const res = await execTool(name, args, state, handlers);
      actions.push({ tool: name, args, result: res });
      messages.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(res).slice(0, 4000) });
    }
  }

  return { ok: true, reply: lastReply || '（工具调用轮数过多，已停下）', actions, messages };
}

/* ═══════════ 工具执行（含确认闸门） ═══════════ */
async function execTool(name, args, state, h) {
  try {
    switch (name) {
      case 'plan_from_text': {
        if (typeof h.planFromText !== 'function') return { ok: false, reason: '未接入' };
        return await h.planFromText(String(args.text || ''), Number(args.shotCount) || 0);
      }
      case 'apply_plan': {
        if (typeof h.applyPlan !== 'function') return { ok: false, reason: '未接入' };
        return await h.applyPlan(Array.isArray(args.shots) ? args.shots : []);
      }
      case 'update_shot': {
        if (typeof h.updateShot !== 'function') return { ok: false, reason: '未接入' };
        return await h.updateShot(String(args.shotId || ''), args.patch || {});
      }
      case 'set_params': {
        if (typeof h.setParams !== 'function') return { ok: false, reason: '未接入' };
        return await h.setParams(args || {});
      }
      case 'run_shots': {
        /* ★ 硬闸门：没 confirm 不跑 */
        if (args.confirm !== true) {
          return { ok: false, needConfirm: true, reason: '要花钱，先让用户确认参数（账号/时长/模型/比例）' };
        }
        if (typeof h.runShots !== 'function') return { ok: false, reason: '未接入' };
        return await h.runShots(Array.isArray(args.shotIds) ? args.shotIds : null);
      }
      case 'retry_failed': {
        if (args.confirm !== true) return { ok: false, needConfirm: true, reason: '重试也要确认' };
        if (typeof h.retryFailed !== 'function') return { ok: false, reason: '未接入' };
        return await h.retryFailed();
      }
      case 'status': {
        if (typeof h.status !== 'function') return { ok: false, reason: '未接入' };
        return await h.status();
      }
      default:
        return { ok: false, reason: '未知工具 ' + name };
    }
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e) };
  }
}

/* ═══════════ 纯规则模式 ═══════════ */
async function ruleTurn(text, state, h, history) {
  const it = parseRuleIntent(text);
  const actions = [];
  const run = async (tool, args) => {
    const res = await execTool(tool, args, state, h);
    actions.push({ tool, args, result: res });
    return res;
  };

  if (it.intent === 'plan') {
    if (typeof h.planFromText !== 'function') {
      /* 没有 LLM 也没有 handler → 用规则拆 */
      const parts = SA.rulesSplit(it.text);
      const shots = parts.map((p, i) => ({ id: 's' + String(i + 1).padStart(2, '0'), kind: 'video', prompt: p }));
      const v = SA.validatePlan({ shots }, state.selection || {});
      return { ok: true, reply: '拆出 ' + v.shots.length + ' 个镜头（规则拆分）：\n' + v.shots.map(s => '· ' + s.id + ' ' + s.prompt).join('\n') + '\n\n要建图吗？建完再确认参数才会开始生成。', actions, plan: v.shots };
    }
    const res = await run('plan_from_text', { text: it.text, shotCount: it.shotCount });
    const n = (res && res.shots && res.shots.length) || 0;
    return {
      ok: true,
      reply: n ? ('拆出 ' + n + ' 个镜头：\n' + res.shots.map(s => '· ' + s.id + ' ' + String(s.prompt).slice(0, 40)).join('\n') + '\n\n要建图吗？')
        : ('没拆出镜头：' + ((res && res.errors) || []).join('；')),
      actions
    };
  }

  if (it.intent === 'apply_only') {
    const res = await run('apply_plan', { shots: state.plan || [] });
    return { ok: true, reply: (res && res.ok) ? ('已建图：' + (res.nodes || 0) + ' 个节点') : ('建图失败：' + ((res && res.reason) || '')), actions };
  }

  if (it.intent === 'update') {
    const idx = Number(it.shotIndex) || 0;
    const shot = (state.plan || [])[idx - 1];
    if (!shot) return { ok: true, reply: '找不到第 ' + idx + ' 个镜头', actions };
    const res = await run('update_shot', { shotId: shot.id, patch: it.patch });
    return { ok: true, reply: (res && res.ok) ? ('已改 ' + shot.id + '，要重跑它吗？') : ('改失败：' + ((res && res.reason) || '')), actions };
  }

  if (it.intent === 'run_all') {
    if (!it.confirm) return { ok: true, reply: '要开始生成吗？先确认：账号策略 / 时长 / 模型 / 比例。确认后说「开始跑」。', actions };
    const res = await run('run_shots', { confirm: true });
    return { ok: true, reply: (res && res.ok) ? ('已提交 ' + (res.count || 0) + ' 个镜头') : ('提交失败：' + ((res && res.reason) || '')), actions };
  }

  if (it.intent === 'retry_failed') {
    const res = await run('retry_failed', { confirm: true });
    return { ok: true, reply: (res && res.ok) ? ('已重试 ' + (res.count || 0) + ' 个失败镜头') : ('重试失败：' + ((res && res.reason) || '')), actions };
  }

  if (it.intent === 'status') {
    const res = await run('status', {});
    return { ok: true, reply: (res && res.text) || JSON.stringify(res).slice(0, 300), actions };
  }

  return {
    ok: true,
    reply: '我现在能做：① 拆镜头建图（说「3 个镜头：A、B、C」）② 改某个镜头（「第 2 个改成…」）③ 开始跑（「开始跑」）④ 重跑失败的。\n（提示：配好 AI 模型后可以用自然语言随便说）',
    actions
  };
}

module.exports = { chatTurn, buildTools, parseRuleIntent, systemPrompt, execTool, postJson, cnNum };
