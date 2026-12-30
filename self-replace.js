/**
 * self-replace.js —— 原地替换正在运行的 exe，然后重启自己
 *
 * 严格按这套逻辑走（2026-11-12 定稿）：
 *   ① 旧 exe 改名挪走：豆包无限画布.exe → 豆包无限画布.exe.old-<时间戳>
 *      （运行中的 exe 不能写，但**能改名** —— 映像句柄带 FILE_SHARE_DELETE）
 *   ② 把新 exe 复制到原文件名（EBUSY 就重试；**不等老进程退出**）
 *   ③ process.kill(waitPid) 收掉旧进程
 *   ④ 重新启动自己（此时必须带 --no-sandbox，否则 asInvoker 版秒死 0x80000003）
 *   ⑤ .old-* 删不掉就留着，下次启动 cleanStaleExeBackups() 清
 *
 * 对照实验（D:\ls2\test-exe-lock5.js）：
 *   直接 copy 覆盖运行中的 exe → EBUSY
 *   先 rename 再 copy           → 成功
 */

const fs = require('fs');
const path = require('path');

function stamp() {
  const d = new Date();
  const p2 = n => (n < 10 ? '0' : '') + n;
  return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
}

function appendLog(logFile, msg) {
  if (!logFile) return;
  try {
    fs.appendFileSync(logFile, '[' + stamp() + '] ' + msg + '\r\n', 'utf8');
  } catch (e) { }
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

/** 进程还活着吗（pid <= 0 当死亡处理） */
function isProcessAlive(pid) {
  const n = Number(pid) || 0;
  if (n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (e) {
    return e && e.code === 'EPERM';   // EPERM = 进程在，只是没权限动它
  }
}

/**
 * ①②③④⑤ 全流程。
 *
 * @param {object} o
 * @param {string} o.self      新版 exe 路径
 * @param {string} o.target    要被替换的老 exe 路径
 * @param {number} [o.waitPid] 老进程 pid（复制完之后收掉它）
 * @param {string} [o.log]     日志文件
 * @param {function} [o.launch] 怎么启动 target，默认 spawn(target, ['--no-sandbox'])
 * @returns {Promise<boolean>} 是否替换成功
 */
async function replaceSelfAndRelaunch(o) {
  const opts = o || {};
  const self = String(opts.self || '');
  const target = String(opts.target || '');
  const waitPid = Number(opts.waitPid) || 0;
  const logFile = opts.log || '';

  appendLog(logFile, 'self-replace start: ' + self + ' -> ' + target);

  if (!self || !target) {
    appendLog(logFile, '参数不全，放弃');
    return false;
  }

  /* ══════ ① 旧 exe 改名挪走（运行中也能改名，不等老进程退出）══════ */
  const bak = target + '.old-' + Date.now();
  let moved = false;
  try {
    fs.renameSync(target, bak);
    moved = true;
    appendLog(logFile, '旧文件已改名: ' + path.basename(bak));
  } catch (e) {
    appendLog(logFile, '改名失败(' + (e && e.code) + ')，直接试着覆盖');
  }

  /* ══════ ② 把新 exe 复制到原文件名（EBUSY 重试）══════ */
  let ok = false;
  let lastErr = '';
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    try {
      fs.copyFileSync(self, target);
      const a = fs.statSync(target).size;
      const b = fs.statSync(self).size;
      if (a === b && a > 0) {
        ok = true;
        appendLog(logFile, 'replaced ok (attempt ' + attempt + ', ' + a + ' 字节)');
        break;
      }
      lastErr = '大小不一致 ' + a + ' != ' + b;
      appendLog(logFile, 'copy 后大小不对: ' + lastErr);
    } catch (e) {
      lastErr = String((e && e.code) || (e && e.message) || e);
      appendLog(logFile, 'copy failed x' + attempt + ': ' + lastErr);
      // 第一次改名没成功的话，这里再抢一次
      if (!moved) {
        try {
          fs.renameSync(target, bak);
          moved = true;
          appendLog(logFile, '补一次改名挪走成功');
        } catch (e2) { }
      }
      await sleep(500);
    }
  }

  /* ══════ ③ 收掉旧进程（它继续活着会重新锁住刚写好的 exe）══════ */
  if (waitPid && isProcessAlive(waitPid)) {
    try {
      process.kill(waitPid);
      appendLog(logFile, '已收掉旧进程 ' + waitPid);
    } catch (e) {
      appendLog(logFile, '收旧进程失败: ' + ((e && e.message) || e));
    }
    await sleep(600);
  }

  /* ══════ ④ 重新启动自己（必须带 --no-sandbox）══════ */
  if (ok) {
    try {
      if (typeof opts.launch === 'function') {
        opts.launch(target);
      } else {
        require('child_process').spawn(target, ['--no-sandbox'], { detached: true, stdio: 'ignore' }).unref();
      }
      appendLog(logFile, 'relaunched');
    } catch (e) {
      appendLog(logFile, '重新打开失败：' + ((e && e.message) || e));
    }
  } else {
    appendLog(logFile, 'replaced FAILED，最后一次错误: ' + lastErr);
  }

  /* ══════ ⑤ .old-* 清理（删不掉就留着，下次启动 cleanStaleExeBackups() 清）══════ */
  if (moved) {
    try {
      fs.unlinkSync(bak);
      appendLog(logFile, '.old 已删除');
    } catch (e) {
      appendLog(logFile, '.old 删不掉（下次启动清理）: ' + (e && e.code));
    }
  }

  return ok;
}

module.exports = { replaceSelfAndRelaunch, isProcessAlive, appendLog, sleep };
