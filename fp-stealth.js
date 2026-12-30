'use strict';
/**
 * fp-stealth.js —— 把「我们是自动化浏览器」的痕迹藏起来（只改「问得到吗」，功能一律不动）
 *
 * 背景（2026-11-24 真机实测，证据来自活窗口 CDP 探针）：
 *   账号窗口里 Object.getOwnPropertyNames(window) 会列出 11 个我们自己注入的全局
 *   （__huabuFp / __doubaoRehook / __doubaoRaw …）；
 *   navigator 自有属性是 ["hardwareConcurrency","userAgentData"]（原生是空数组）；
 *   screen 自有属性是 6 个读数（原生也是空数组）。
 *   豆包风控 SDK bdms-sdk 枚举一遍就全拿到 → 登录直接要验证。
 *   （实测：HOOK_OFF=1 FP_OFF=1 时登录正常；开着就被要求验证。）
 *
 * 做法（两层，都不动功能）：
 *   ① PRELUDE_SOURCE —— 页面里注入，把五个内省 API 包一层，过滤掉「我们造出来的」键。
 *      补丁函数用 Proxy 转发原函数，toString() 仍是 [native code]。
 *        Object.getOwnPropertyNames / Object.keys / Reflect.ownKeys
 *        Object.getOwnPropertyDescriptor / Object.getOwnPropertyDescriptors
 *   ② HIDE_SOURCE —— 注入完成后把那些属性改成 non-enumerable，挡掉没法 patch 的 for-in。
 *
 * ⚠️ 故意不藏 pemrissions：那是豆包 bdms-sdk 自己往 navigator 上写的探针
 *    （它写完会读回来校验），藏了它回读失败反而更可疑。
 *
 * ⚠️ PRELUDE 必须走 executeJavaScript 打进去。之前只靠
 *    Page.addScriptToEvaluateOnNewDocument 注册，结果 main.js 在 did-finish-load 的
 *    finally 里 detach 了调试器 → 注册作废 → 补丁从没执行（实测 __hbStealth=undefined）。
 *
 * 边界（诚实说明）：
 *   · 'xxx' in window、window.xxx 直接取值仍然拿得到 —— 除非代理 window（风险太大，没做）
 *   · 对方若比对「getOwnPropertyNames 本身是不是原生」，理论上能看出来；那是第二层探测
 */

/* window 上要隐藏的注入全局（新增注入全局时记得加这里） */
const HIDDEN_NAMES = [
  '__huabuFp',
  '__doubaoRehook',
  '__doubaoRaw',
  '__doubaoRawReady',
  '__doubaoState',
  '__doubaoRepack',
  '__doubaoBatchSeq',
  '__doubaoInstallApplyTrace',
  '__huabuHuman',
  '__huabuHumanWatch',
  '__huabuCurConv'
];

/* window 上的名字前缀（兜住漏网的兄弟全局） */
const HIDDEN_PREFIX = '__huabu|__doubao|__hbStealth';

/* navigator / screen 上我们自己加的读数 —— 原生浏览器这两个对象的自有属性是空数组 */
const NAV_KEYS = ['hardwareConcurrency', 'languages', 'userAgentData'];
const SCREEN_KEYS = ['width', 'height', 'availWidth', 'availHeight', 'colorDepth', 'pixelDepth'];

const PRELUDE_SOURCE = `(() => {
  try {
    if (window.__hbStealth === 1) return;
    try { Object.defineProperty(window, '__hbStealth', { value: 1, enumerable: false, configurable: true, writable: true }); } catch (e) {}

    var OURS = /^(${HIDDEN_PREFIX})/;
    var NAV = ${JSON.stringify(NAV_KEYS)};
    var SCR = ${JSON.stringify(SCREEN_KEYS)};

    var like = function (fn, name, orig) {
      try { Object.defineProperty(fn, 'name', { value: name || fn.name, configurable: true }); } catch (e) {}
      var target = orig || fn;
      try {
        return new Proxy(target, {
          apply: function (t, self, args) { return Reflect.apply(fn, self, args); }
        });
      } catch (e) { return fn; }
    };

    var dropOne = function (o, k) {
      if (typeof k !== 'string') return false;
      if (OURS.test(k)) return true;
      try {
        if (o === window.navigator && NAV.indexOf(k) >= 0) return true;
        if (o === window.screen && SCR.indexOf(k) >= 0) return true;
      } catch (e) {}
      return false;
    };

    var drop = function (o, arr) {
      if (!arr || typeof arr.length !== 'number') return arr;
      var out = [], i;
      for (i = 0; i < arr.length; i += 1) {
        if (dropOne(o, arr[i])) continue;
        out.push(arr[i]);
      }
      return out;
    };

    var gopn = Object.getOwnPropertyNames;
    Object.getOwnPropertyNames = like(function (o) { return drop(o, gopn.apply(Object, arguments)); }, 'getOwnPropertyNames', gopn);

    var okeys = Object.keys;
    Object.keys = like(function (o) { return drop(o, okeys.apply(Object, arguments)); }, 'keys', okeys);

    var rkeys = Reflect.ownKeys;
    Reflect.ownKeys = like(function (o) { return drop(o, rkeys.apply(Reflect, arguments)); }, 'ownKeys', rkeys);

    var gopd = Object.getOwnPropertyDescriptor;
    Object.getOwnPropertyDescriptor = like(function (o, p) {
      if (dropOne(o, p)) return undefined;
      return gopd.apply(Object, arguments);
    }, 'getOwnPropertyDescriptor', gopd);

    var gopds = Object.getOwnPropertyDescriptors;
    if (gopds) {
      Object.getOwnPropertyDescriptors = like(function (o) {
        var d = gopds.apply(Object, arguments);
        if (d) { for (var k in d) { if (dropOne(o, k)) delete d[k]; } }
        return d;
      }, 'getOwnPropertyDescriptors', gopds);
    }
  } catch (e) { /* 隐身失败也绝不能把页面搞挂 */ }
})();`;

/* 注入完成后跑一次：把我们的属性改成不可枚举（挡 for-in） */
const HIDE_SOURCE = `(() => {
  var N = ${JSON.stringify(HIDDEN_NAMES)};
  var OBJ = [
    [window.navigator, ${JSON.stringify(NAV_KEYS)}],
    [window.screen, ${JSON.stringify(SCREEN_KEYS)}]
  ];
  var n = 0;
  var hide = function (t, k) {
    try {
      /* 必须用 Reflect 那个 —— Object.getOwnPropertyDescriptor 已被本补丁改过 */
      var d = Reflect.getOwnPropertyDescriptor(t, k);
      if (!d || !d.enumerable) return;
      if (d.get || d.set) Object.defineProperty(t, k, { get: d.get, set: d.set, enumerable: false, configurable: true });
      else Object.defineProperty(t, k, { value: d.value, writable: true, enumerable: false, configurable: true });
      n += 1;
    } catch (e) {}
  };
  for (var i = 0; i < N.length; i += 1) hide(window, N[i]);
  for (var j = 0; j < OBJ.length; j += 1) {
    var t2 = OBJ[j][0], ks = OBJ[j][1];
    if (!t2) continue;
    for (var m = 0; m < ks.length; m += 1) hide(t2, ks[m]);
  }
  return n;
})();`;

module.exports = { HIDDEN_NAMES, HIDDEN_PREFIX, NAV_KEYS, SCREEN_KEYS, PRELUDE_SOURCE, HIDE_SOURCE };
