# 豆包无限画布工具 · 项目指令（AGENTS.md）

> 这是**工作区指令基线**，由 agent 自动加载。开工先读完本文件，再按 `记忆仓库/index.md` 去读具体记忆。
> ⚠️ 历史记忆都在 `记忆仓库/`。老记忆文件里写的 `/memories/repo/xxx.md` 现在就指 `记忆仓库/repo/xxx.md`，
> `/memories/`（用户级）指机器级的通用坑，内容已搬到本文件第 3 节和 `记忆仓库/repo/build-and-traps.md`。

---

## 1. 这个项目是什么

Electron 38 桌面端「豆包无限画布」：**多豆包账号分区隔离浏览器 + 无限画布编排 + 自动把任务提交到豆包/dola + 把无水印原片/原视频回传画布**。

| 部分 | 位置 | 说明 |
|---|---|---|
| 客户端 | 项目根（`main.js` `preload.js` `license.js` `index.html` `bootstrap.js` …） | 用户拿到的主程序 |
| 授权后端 | `license-server/`（PHP 8 + MySQL + 管理后台 + 易支付） | RSA 签发响应签名与任务票 |
| 官网 | `官网/` | 静态站，部署到 `huabu.mxlg.cn`，`api.php` 是转发代理 |
| 原生模块 | `native/secret.node`（N-API） | 接口地址/密钥/视频原片参数编译进二进制 |
| 打包 | `scripts/pack.js` + `scripts/obfuscate.js`（electron-builder 25.1.8） | 见第 5 节 |

**反破解是两条线，别答成一条**：① 服务端下发代码（AES-256-GCM 密文 → 内存 V8 跑，磁盘不留明文）；② `native/secret.node`（要干活必须来取材料）+ 打包混淆（抗反混淆档，`PACK_OBF_HARD=1` 才开 selfDefending/debugProtection）。细节见 `记忆仓库/repo/build-and-traps.md` 开头的「反破解 / 抗反混淆现状」。

---

## 2. 工作环境（Windows / PowerShell 5.1）

| 项 | 值 |
|---|---|
| 项目根 | `d:\豆包无限画布工具` |
| **探针/校验脚本** | **`D:\ls2\`**（几百个 `.js`/`.bat`，**不在项目里，但极其重要**——打包验证、真机探针、日志查看器全在那） |
| 跑源码版 | `npm start`（electron 在 `node_modules\electron\dist\electron.exe`） |
| 日志 | `data\logs\media.log`（**启动时若 >2MB 自动清空**）、`data\logs\jobs.jsonl` |
| 数据 | `data\settings.json`（只有 `chatUrls` / `downloadDir` / `maxParallelPerAccount` 三键）、`data\accounts.json`、`data\canvases.json` |
| CDP 端口 | 主窗口 dev `9222`；豆包账号窗口（WebView2）`9400` / `49100`；dola 走外置 Edge |
| 打包产物 | `dist-<ver>\win-unpacked\`（目录版）、`app.asar` 在 `resources\` |

**PowerShell 5.1 的坑（违反就白查一轮）**：
- 用 `;` 串命令，**不要 `&&`**；`.ps1` 文件必须是 ASCII（中文会崩）。
- 中文路径复制一律写 node 脚本用 `fs.cpSync`，**不要**走 PowerShell（引号会被吃、路径会插空格）。
- `create_and_run_task` / 终端任务**按 label 复用** → 标签带版本号。
- 打包/长任务一律用 `Start-Process cmd.exe -ArgumentList "/c","node ... > log.txt 2>&1"` 跑**独立进程**（终端收尾会杀子进程，曾因此打坏包）。
- 冒烟别信 `MainWindowTitle`（CIM 常返回空 → 误判「起不来」），用 CDP `/json/list` 或看 `media.log` 有没有新行。

---

## 3. 硬规则（用户明确要求过，违反 = 白干）

1. **用简体中文回答**；先给结论/证据，再解释。
2. **不许用模拟界面 / 工装页「证明」功能**。用户明确反感（原话大意：不要再用模拟界面验证）。要**真机、真日志、真 CDP**。UI 类结论必须先看**几何坐标或截图**，不许只 dump DOM 文本就说「渲染正常」（曾因此报过假结论被骂）。
3. 用户指出的具体控件，**必须真的去点**；读按钮文案 ≠ 点按钮。
4. **改前端文件必须同一步升 `?v=`**（`index.html` 里的外链 js/css），否则浏览器跑旧缓存 → 会得出「改了没生效」的错误结论。排查第一件事：`fetch(url).text()` 看服务端返回里有没有新写的内容。
5. 改完立刻语法自检：`node --check <file>`；前端 JS 的两条硬检查（`node --check` 查不出来）：`</script>` 必须成对、**调用了但没定义的函数**要扫（曾写出不存在的 `saveDraft()`）。
6. 版本号**只有 `package.json` 一处**（检查脚本会自己推导，不用改针）。
7. 打包前后：`node scripts/obfuscate.js check` 必须报「源码是干净的」；打完 `build\obf-backup` 必须**不存在**（= 源码已还原、sha256 对得上）。**源码绝不允许停在混淆态**。
8. `main.js` 的「半混淆风格」（局部变量 `_0x…`、`!![]`、`String(x)['trim']()`、`Date['now']()`）**是这个文件本身的写法，不是打包产物**，不要当成 bug。**但绝对不要批量改这些名字**——`driveDoubao(win, { taskType: _0x…, modelLabel: _0x… })` 的函数体里**只能用 `_0x` 名字**，改成裸名立刻 `ReferenceError`（只有 dola 账号会炸）。改完扫一遍：`node D:\ls2\scan-drivedoubao.js`。
9. 交付目录版给用户前，**删掉 `dist-<ver>\win-unpacked\data`**（里面有账号 cookie，曾差点泄露）。
10. 诚实边界：`php -l` / `node --check` 只查语法；改动**必须真跑一次**才算验证。没验证的事就写「未验证」，别含糊。

---

## 4. 关键文件地图

| 文件 | 职责 / 注意 |
|---|---|
| `main.js`（~8700 行） | 全部业务逻辑：窗口、分区会话、豆包/dola 自动化、下载拦截、指纹、授权客户端、更新 |
| `index.html`（~9100 行） | 全部 UI（暗色画布 + 节点卡片 + 浮层），无框架。**页面是本地文件 → 改它必须重新发包** |
| `preload.js` | 渲染进程白名单：`window.doubaoDesk.*` |
| `bootstrap.js` | 启动器：拉服务器代码包（AES）→ 内存 VFS → `vm` 跑 |
| `doubao-media.js` | 注入页面的钩子（`HOOK_SOURCE` 模板字符串）+ 结果回传画布。⚠️ 钩子里写正则**不能带反斜杠**（`\d` 会被模板字符串吃掉），用 `[0-9]` |
| `doubao-video-raw.js` | 无水印原片地址（凭服务器签的票） |
| `doubao-brief.js` | 豆包提示语「压短」规则 |
| `fingerprint.js` | 每账号独立设备指纹（伪装成哪个 Chrome / 显卡型号） |
| `license.js` + `license-config.json` | 授权客户端（心跳/领票/套餐/支付） |
| `ext-window.js` / `webview-window.js` | 外置浏览器 / 内置 WebView2 账号窗口 |
| `stage-director.js` `stage-image.js` `storyboard-splitter.js` | 导演工作台 / 机位画面 / 分镜 |
| `openai-provider.js` | API 接入（safeStorage 保管用户的 API Key） |
| `scripts/pack.js` `scripts/obfuscate.js` `scripts/strip-comments.js` `scripts/secret-keep.js` | 打包 + 混淆 + 还原 + 加壳 |

---

## 5. 常用命令（照抄，别自己发明）

```powershell
# 跑源码版
npm start

# 语法自检
node --check main.js; node --check doubao-media.js; node --check preload.js

# 混淆状态（必须「源码是干净的」）
node scripts\obfuscate.js check

# 打包目录版（版本号先改，只有一处）
node D:\ls2\fix-package-json.js 2.7.5
$env:PACK_OUT='dist-2.7.5'; $env:PACK_STRIP='1'; node scripts\pack.js dir
# 抗反混淆重档再额外加：$env:PACK_OBF_HARD='1'

# 打完必须做
Remove-Item 'dist-2.7.5\win-unpacked\data' -Recurse -Force -ErrorAction SilentlyContinue   # 防泄露
Test-Path 'build\obf-backup'          # 必须 False
node D:\ls2\check-asar-count.js       # 包内文件数 / 版本号
node D:\ls2\verify-pack-strings.js    # 与上一版对比，确认新文案进包
node D:\ls2\smoke-cdp.js dist-2.7.5   # 冒烟：看 CDP /json/list + media.log 新行
```

⚠️ 打包时工作区源码会被**原地混淆**再自动还原 —— 如果你在打包过程中读 `main.js`，会看到「1 行、无注释、几十万次 `_0x(0x…)`」的样式，那是**临时状态**，打完就没了。别据此判断源码坏了。

---

## 6. 豆包 / dola 自动化的真机判据（都实测过）

- **技能栏**：`div[class*=overflow-visible-item]` —— 技能入口是 `div`，**不是 button**（旧选择器只查 button → 「更多技能」路径从来没跑起来过）。
- **技能页退出 chip**：`[data-testid=skill_input_exit_button]`。**只认它**；不要把「下半屏某个 button 文案像技能名」当入口（曾误命中入口）。
- **模型胶囊**：`BUTTON` 文案含「模型」；菜单项是 `DIV[role=menuitem]`。
- **比例 / 时长**：同一层 `[role=menu]`；比例项是普通 `button`；时长是 `[role=slider]`（`min=0→4s`、`max=11→15s`），CDP `rawKeyDown` + `keyUp` **一次一格**。
- **胶囊是开 / 关切换**：已经开着就别再点（点两下 = 关掉面板 → 「比例/时长选不上」）。要先读 UI 胶囊文案判断状态。
- **有效点击 = CDP `Input.dispatchMouseEvent`**；`sendInputEvent` 在 WebView2 账号窗口经常点不动。
- **等页面**：`waitPageIdle`（`PAGE_IDLE_SEL` 快照连续 300ms 不变且 `readyState=complete`，15s 上限）。随机停顿已删除 —— 用户要求「页面加载完立刻走下一步」。
- **提交前自检**：会打「提交前 UI 自检：模型胶囊 / 比例·时长胶囊」；提交后打「提交诊断（防反问）」。
- **防反问**：默认只改请求体里的 `ability_param.input_box_content.user_input_content`（可见正文不动）；`window.__doubaoNoReask === 0` 整体关闭（主进程 `NO_REASK=0`）；`window.__doubaoNoReaskText === 1` 才连可见正文/prompt 一起改。命中情况写 `window.__doubaoNoReaskHit`。

---

## 7. 记忆仓库索引（`记忆仓库/index.md` 是同一份，可自行维护）

| 文件 | 内容 | 什么时候读 |
|---|---|---|
| `repo/build-and-traps.md` | 打包/加壳/反混淆/冒烟全套坑（110KB，**最重要**） | 任何打包、发版、验证前 |
| `repo/doubao-canvas.md` | 画布 UI 与节点交互、账号调度、水印、重取无水印、@ 引用、上传图片 | 改画布 / `index.html` |
| `repo/notes.md` | 杂项笔记（52KB） | 找不到时翻 |
| `repo/dola.md` | dola 站点适配（登录、强开、额度） | 动 dola |
| `repo/pack-verify.md` | 「包里装的到底是什么」+ asar 解包公式 + 验证脚本 | 验包 |
| `repo/license-server.md` | 授权后端全部细节 | 动服务端 |
| `repo/fingerprint.md` / `fingerprint-antidetect.md` | 指纹伪装与反检测实测 | 动指纹 |
| `repo/incognito.md` | 无痕（内存分区）+ CK 存档（cookie 不落盘） | 动账号窗口 |
| `repo/extwin-外置浏览器.md` | 外置浏览器（dola 用的那个）全流程 | 动外置窗口 |
| `repo/index-html-ui.md` | 界面结构 | 动界面 |
| `repo/remote-code.md` | 服务器下发代码包机制 | 动 bootstrap |
| `repo/security.md` | 安全加固 | 涉密钥 |
| `repo/mac-port.md` / `video-15s.md` / `doubao-video-raw.md` / `huabu.md` / `doubao-newchat-flow.md` / `dola-login-ui.md` | 专题 | 按需 |
| `session/*.md` | 按日期的单轮改动记录 | 想知道「某天为什么这么改」 |

---

## 8. 当前状态（2026-10-17 交接点）

- **源码目录 = 最新**：`package.json` **2.7.4**，`main.js` / `doubao-media.js` 都是可读源码（`build\obf-backup` 不存在，`obf:check` 干净）。
- ⚠️ **`dist-2.7.4` 是旧包**（2026-10-16 23:12 打的），**不含**最后一轮的修复（防反问 / 胶囊开-关 / 取消随机停顿 / 比例·时长确认）→ **要发给别人必须先重打 2.7.5**。
- 本会话已修（有真机日志证据）：`readCurrentSkill`（只认 testid 退出 chip）、`openChipMenu` 成功路径 `return ![]` 的真根因、胶囊开/关重复点击、比例/时长确认、防反问（真机 `在等确认=否`）、随机停顿 → `waitPageIdle`。
- **待办**：① 豆包「提交」按钮偶发点不到（现有回车兜底，未彻底修）；② 防反问是否要连可见正文一起改（看真机长跑结论）；③ 重打 **2.7.5** 并发人；④ `dist-2.6.10` 被占用删不掉，**重启电脑后** `Remove-Item 'D:\豆包无限画布工具\dist-2.6.10' -Recurse -Force`。

---

## 9. 交接备注（本文件由 VS Code Copilot 生成）

- 旧会话的历史记忆已全量拷进 `记忆仓库/`；`D:\ls2\` 里的脚本、`D:\ls2\*.txt` 日志都还在。
- 旧会话里用过的关键探针（路径照抄）：`check-chip-source.js`、`check-hook-syntax.js`、`test-no-reask-guard.js`、`show-log-range.js`、`check-asar-count.js`、`verify-pack-strings.js`、`scan-coords.js`、`scan-drivedoubao.js`、`smoke-cdp.js`、`pack-dir-hard.js`、`run-obf-test.ps1`、`leak-in-asar.js`。
- 如果 Harness 的工作区沙箱只允许项目目录，需要在设置里把 **`D:\ls2` 也加进来**（否则一半工具用不了）。
- 用户的偏好：能自动的都自动、别给他手动按钮；报结论要带证据；不要问他要授权/范围，直接做。
