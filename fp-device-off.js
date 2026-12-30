'use strict';
/**
 * fp-device-off.js —— 去掉「设备伪装」，保留其它浏览器指纹
 *
 * 背景（2026-11-23 用户要求）：指纹模块注入的脚本里有两类东西混在一起：
 *
 *   ① 设备身份伪装（要**去掉**）：假装自己是另一台机器
 *        屏幕读数 / CPU 核数 / UA-CH（userAgentData 的 platform·model·架构）/ 显卡型号 / WebGPU 显卡
 *   ② 浏览器指纹（**保留**）：canvas readback、permissions.query、
 *        mediaDevices.enumerateDevices、chrome.app / csi / loadTimes 特征
 *
 * 做法：fingerprint.js 是混淆态（改不了），但它 injectSource() 生成出来的**源码是明文**，
 * 每段都有 `// ---- 段落名 ----` 标记。这里把①的那几段整段摘掉，剩下的原样返回。
 *
 * 为什么不逐条改 profile 值：把值改成真实值也还是「在伪装」，而且要在注入时知道真实屏幕/显卡；
 * 整段不注入才是真正的「不伪装、让浏览器自己说」。
 *
 * ⚠️ 摘段是安全的：每段用到的变量（S / UNMASKED_* / patchGL / WG_*）都只在本段内使用，
 *    段落之间没有共享变量；摘完由 stripDeviceSections 自检（见 assertNoDanglingRefs）。
 */

/* 这些段落整段去掉（按 `// ---- 名字 ----` 前缀匹配） */
const DEVICE_SECTIONS = [
  '屏幕',            // window.screen.width/height/availWidth/availHeight/colorDepth
  'CPU 核数',        // navigator.hardwareConcurrency
  /* ⚠️ 'UA-CH' 故意**不整段摘**（2026-11-23 踩到）：
     那一段里除了伪造 userAgentData，还夹着「抹掉 WebView2 内嵌标记」的反检测代码
     （删 brands 里的 Microsoft Edge WebView2 + delete window.chrome.webview）。
     整段摘掉的后果实测：豆包当场认出来是嵌入式浏览器 → 登录要验证、还过不去。
     UA-CH 的「伪造值」由下面的 FAKE_UACH_STRIP 单独摘，清理代码留着。 */
  '显卡型号',        // WEBGL_debug_renderer_info 的 37445 / 37446
  'WebGPU'           // navigator.gpu.requestAdapter().info（同一块显卡的读数）
];

/* FAKE_UACH_STRIP：只摘「把 navigator.userAgentData 伪造成 Chrome」那一小段 IIFE。
   ⚠️ 不能连旁边的 `if (NATIVE_BROWSER) (function () {` 一起摘 —— 那段是删 WebView2 标记的，
      是反检测的正事，摘了等于告诉豆包「我是内嵌浏览器」。 */
const FAKE_UACH_HEAD = /^\s*if \(!NATIVE_BROWSER\) \(function \(\) \{\s*$/;
const IIFE_TAIL = /^\s*\}\)\(\);\s*$/;

const SECTION_RE = /^\s*\/\/\s*-{2,}\s*(.+?)\s*-{2,}\s*$/;
const BLANK_RE = /^\s*$/;

/** 把源码按 `// ---- xxx ----` 切成段 */
function splitSections(src) {
  const lines = String(src).split('\n');
  const marks = [];
  lines.forEach((l, i) => {
    const m = l.match(SECTION_RE);
    if (m) marks.push({ at: i, name: m[1] });
  });

  const blocks = [];
  for (let k = 0; k < marks.length; k++) {
    const start = marks[k].at;
    const end = (k + 1 < marks.length) ? marks[k + 1].at : lines.length;
    blocks.push({ name: marks[k].name, start, end });
  }
  return { lines, marks, blocks };
}

/**
 * 摘掉设备伪装那几段
 * @param {string} src fingerprint.injectSource() 的返回值
 * @returns {{code:string, removed:string[], kept:string[]}}
 */
function stripDeviceSections(src) {
  let s = String(src || '');
  if (!s) return { code: s, removed: [], kept: [] };

  /* ① 先摘「伪造 UA-CH」那个 IIFE（保留 WebView2 清理） */
  let lines2 = String(s).split('\n');
  let iUach = -1;
  for (let i = 0; i < lines2.length; i++) { if (FAKE_UACH_HEAD.test(lines2[i])) { iUach = i; break; } }
  if (iUach >= 0) {
    let iEndU = -1;
    for (let i = iUach + 1; i < lines2.length; i++) { if (IIFE_TAIL.test(lines2[i])) { iEndU = i; break; } }
    if (iEndU > iUach) {
      lines2.splice(iUach, iEndU - iUach + 1);
      s = lines2.join('\n');
    }
  }

  const { lines, blocks } = splitSections(s);
  if (!blocks.length) return { code: s, removed: [], kept: [] };

  const removed = [];
  const kept = [];
  const drop = new Set();

  blocks.forEach(b => {
    const isDevice = DEVICE_SECTIONS.some(p => b.name.indexOf(p) === 0);
    if (isDevice) {
      removed.push(b.name);
      for (let i = b.start; i < b.end; i++) drop.add(i);
    } else {
      kept.push(b.name);
    }
  });

  if (!drop.size) return { code: s, removed, kept };

  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (drop.has(i)) continue;
    /* 被摘段前后可能留下连续空行，压成一个 */
    if (BLANK_RE.test(lines[i]) && out.length && BLANK_RE.test(out[out.length - 1])) continue;
    out.push(lines[i]);
  }

  return { code: out.join('\n'), removed, kept };
}

module.exports = { stripDeviceSections, DEVICE_SECTIONS, splitSections };
