'use strict';
/* ═══════════════════════════════════════════════════════════════════════
   shot-agent.js —— 一键成片 agent 的纯逻辑层（不碰 UI、不碰账号窗口）
   职责：
     1) 规则拆镜头（LLM 不可用时的兜底）
     2) ShotPlan 校验（LLM 输出必须过这里）
     3) ShotPlan → 画布节点 + 连线（确定性映射）
     4) 账号轮换分配（一号一任务、同号串行）
     5) 独立 LLM 配置读写（和现有「API 接入」分开，key 单独存）
   ═══════════════════════════════════════════════════════════════════════ */

const fs = require('fs');
const path = require('path');

/* ═══════════ 1. 规则拆镜头（兜底） ═══════════ */
/**
 * 支持三种写法：
 *   每行一条：A\nB\nC
 *   圈号：①②③ 或 1. 2. 3. 或 1、2、3、
 *   逗号/分号/句号切（最不聪明，但保证能出东西）
 */
function rulesSplit(text) {
  let raw = String(text || '').trim();
  if (!raw) return [];

  /* 剥掉「3 个镜头：」「帮我做 3 个分镜，」「拆成 3 段」这类前缀，别让它变成第一个镜头 */
  const PREFIX = [/^[\s\S]{0,12}?(?:拆成|做成|生成|帮我做|帮我出|来|要)\s*[0-9一二三四五六七八九十]{1,3}\s*个?\s*(?:镜头|分镜|段)[：:，,。\s]*/, /^[0-9一二三四五六七八九十]{1,3}\s*个?\s*(?:镜头|分镜|段)[：:，,。\s]*/];
  for (const re of PREFIX) {
    const t = raw.replace(re, ' ').trim();
    if (t && t !== raw) { raw = t; break; }
  }
  if (!raw) return [];

  /* 优先按行 */
  let parts = raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (parts.length >= 2) return parts.map(clean);

  /* 圈号 */
  const circled = raw.split(/[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳]/).map(s => s.trim()).filter(Boolean);
  if (circled.length >= 2) return circled.map(clean);

  /* 数字序号 */
  const numbered = raw.split(/(?:^|[；;。\s])\s*\d{1,2}\s*[.、)）]\s*/).map(s => s.trim()).filter(Boolean);
  if (numbered.length >= 2) return numbered.map(clean);

  /* 分号 / 句号 */
  const semi = raw.split(/[；;。]/).map(s => s.trim()).filter(Boolean);
  if (semi.length >= 2) return semi.map(clean);

  return [clean(raw)];
}

function clean(s) {
  return String(s || '')
    .replace(/^[\s,，、.。:：\-\u2013\u2014]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ═══════════ 2. ShotPlan 校验 ═══════════ */
const RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'auto'];
const MODELS = ['seedance-2-mini', 'seedance-2-fast', 'seedance-2-pro', 'seedance-2.5', 'seedance-2.5-flash', 'seedream-4.5', 'seedream-5.0-flash'];

/**
 * 校验并规整 shots。返回 { ok, shots, errors }
 * 任何一条不合法：整体不算过（宁可重问 LLM，也不要带坏数据去花钱）
 */
function validatePlan(plan, defaults) {
  const d = defaults || {};
  const errors = [];
  const src = (plan && Array.isArray(plan.shots)) ? plan.shots : (Array.isArray(plan) ? plan : []);
  if (!src.length) return { ok: false, shots: [], errors: ['shots 为空'] };
  if (src.length > 30) errors.push('镜头数 ' + src.length + ' 超过 30（太多会跑很久）');

  const shots = [];
  const usedIds = new Set();

  src.forEach((s, i) => {
    const id = String((s && s.id) || ('s' + String(i + 1).padStart(2, '0')));
    const prompt = clean(String((s && (s.prompt || s.text)) || ''));
    if (!prompt) { errors.push(id + ' 没有提示词'); return; }
    if (usedIds.has(id)) errors.push(id + ' 重复了'); 
    usedIds.add(id);

    let kind = String((s && s.kind) || d.kind || 'video');
    if (kind !== 'video' && kind !== 'image') kind = 'video';

    let model = String((s && s.model) || d.model || (kind === 'image' ? 'seedream-4.5' : 'seedance-2-mini'));
    if (MODELS.indexOf(model) < 0) errors.push(id + ' 模型不认识：' + model);

    let ratio = String((s && s.ratio) || d.ratio || '16:9');
    if (RATIOS.indexOf(ratio) < 0) { errors.push(id + ' 比例不认识：' + ratio); ratio = '16:9'; }

    const cap = (model === 'seedance-2.5' || model === 'seedance-2.5-flash') ? 30 : 15;
    let duration = Number((s && s.duration) || d.duration || 5) || 5;
    if (kind === 'video') {
      duration = Math.min(cap, Math.max(4, duration));
    } else {
      duration = 0;
    }

    const refs = Array.isArray(s && s.refs) ? s.refs.map(String).filter(Boolean) : [];

    shots.push({ id, kind, prompt, model, ratio, duration, refs });
  });

  if (!shots.length && !errors.length) errors.push('没有可用镜头');
  return { ok: errors.length === 0, shots, errors };
}

/* ═══════════ 3. ShotPlan → 画布节点 ═══════════ */
/**
 * 布局：按依赖层级分列（x = 列 * 间距），同层按行排（y = 行 * 间距）
 * 节点 id 直接用 shot id（s01…），重跑能对上
 * @returns { nodes:[{id,shotId,kind,prompt,model,ratio,duration,refs,x,y}], edges:[{from,to}] }
 */
function buildGraph(shots, opt) {
  const o = opt || {};
  const COL_W = Number(o.colWidth) || 420;
  const ROW_H = Number(o.rowHeight) || 320;
  const ORIGIN_X = Number(o.originX) || 120;
  const ORIGIN_Y = Number(o.originY) || 120;

  /* 层级：refs 指向的节点在前 */
  const byId = {};
  shots.forEach(s => { byId[s.id] = s; });
  const level = {};
  const calc = (id, seen) => {
    if (level[id] !== undefined) return level[id];
    if (seen.has(id)) return 0;                    /* 环 */
    seen.add(id);
    const s = byId[id];
    if (!s || !s.refs.length) { level[id] = 0; return 0; }
    const lv = 1 + Math.max.apply(null, s.refs.map(r => calc(r, seen)).concat([0]));
    level[id] = lv;
    return lv;
  };
  shots.forEach(s => calc(s.id, new Set()));

  const colCount = {};
  const nodes = [];
  shots.forEach(s => {
    const lv = level[s.id] || 0;
    const row = colCount[lv] || 0;
    colCount[lv] = row + 1;
    nodes.push({
      id: s.id, shotId: s.id, kind: s.kind, prompt: s.prompt,
      model: s.model, ratio: s.ratio, duration: s.duration,
      refs: s.refs.slice(),
      x: ORIGIN_X + lv * COL_W,
      y: ORIGIN_Y + row * ROW_H,
      status: 'idle', dirty: true, fileUrl: '', lastError: ''
    });
  });

  const edges = [];
  shots.forEach(s => s.refs.forEach(r => {
    if (byId[r]) edges.push({ from: r, to: s.id });
  }));

  return { nodes, edges };
}

/* ═══════════ 4. 账号轮换分配 ═══════════ */
/**
 * policy: 'rotate'（按顺序轮换）| 'auto'（挑最空闲的）| 'fixed'（全用指定号）
 * accounts: [{id, name, quotaLeft?}]
 * 规则：一个号同时只跑一条（同号串行），返回每个 shot 用哪个账号
 */
function assignAccounts(shots, accounts, policy, fixedId) {
  const list = (accounts || []).filter(a => a && a.id);
  if (!list.length) return { ok: false, reason: '没有可用账号', assign: [] };

  if (policy === 'fixed') {
    const hit = list.find(a => String(a.id) === String(fixedId));
    if (!hit) return { ok: false, reason: '指定的账号不在可用列表里', assign: [] };
    return { ok: true, assign: shots.map(s => ({ shotId: s.id, accountId: hit.id, accountName: hit.name || '' })) };
  }

  const assign = [];
  if (policy === 'auto') {
    /* 贪心：每次挑「已分到最少条」的号 */
    const load = {};
    list.forEach(a => { load[a.id] = 0; });
    shots.forEach(s => {
      let best = list[0];
      list.forEach(a => { if (load[a.id] < load[best.id]) best = a; });
      load[best.id] += 1;
      assign.push({ shotId: s.id, accountId: best.id, accountName: best.name || '' });
    });
    return { ok: true, assign };
  }

  /* rotate */
  shots.forEach((s, i) => {
    const a = list[i % list.length];
    assign.push({ shotId: s.id, accountId: a.id, accountName: a.name || '' });
  });
  return { ok: true, assign };
}

/* ═══════════ 5. 独立 LLM 配置（和现有 API 接入分开） ═══════════ */
const LLM_KEY = 'agentLlm';        /* settings.json 里独立的一段 */

function readLlmConfig(dataDir) {
  try {
    const f = path.join(dataDir, 'settings.json');
    const j = JSON.parse(fs.readFileSync(f, 'utf8')) || {};
    const c = j[LLM_KEY] || {};
    return {
      baseUrl: String(c.baseUrl || '').replace(/\/+$/, ''),
      model: String(c.model || ''),
      hasKey: !!c.apiKeyCipher,
      temperature: Number(c.temperature) || 0.4,
      timeoutMs: Number(c.timeoutMs) || 60000
    };
  } catch (e) {
    return { baseUrl: '', model: '', hasKey: false, temperature: 0.4, timeoutMs: 60000 };
  }
}

function llmReady(cfg) {
  return !!(cfg && cfg.baseUrl && cfg.model && cfg.hasKey);
}

module.exports = {
  rulesSplit, validatePlan, buildGraph, assignAccounts,
  readLlmConfig, llmReady,
  RATIOS, MODELS, LLM_KEY
};
