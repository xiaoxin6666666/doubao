# 豆包无限画布 · 全开源 GitHub都用不明白你玩什么不用来找我不解释已全开源
最近很多脑瘫都说用不了了用不了了是你们自己不会用还要来逼逼叨叨软件不能用了我肯定会更新但是能用我还有什么可更新的
反正现在开源了你们想怎么弄怎么弄和我无关  开源了还用不明白你们真可以洗洗睡了
这是「豆包无限画布」桌面端里 **AI Agent 对话面板** 这一部分的源码，
从主项目拆出来单独开源。主项目（豆包、无水印、4K、授权后端）不在此仓库。完整压缩包也上传了玩不明白就退网
有几个文件混淆无法还原不影响使用能改能加就自己弄到手是必须要自己先改一下的
## 这个仓库里有什么
全开源压缩包自己下 要加什么功能自己加
<img width="1819" height="955" alt="ecccf10c9af5904931727e781045a996" src="ecccf10c9af5904931727e781045a996.png" />


| 文件 | 作用 |
|---|---|
| `src/agent-ui.js` | Agent 对话面板（约 100KB）：工具调用循环、多轮对话、技能路由、附件、确认卡片、会话记忆、四套配色 |
| `src/agent-models.js` | 多厂商模型适配层：DeepSeek / OpenAI / Google / Anthropic / 自定义（OpenAI 兼容）、思考强度、模型列表拉取 |
| `src/office-text.js` | 不装依赖解析 .docx / .xlsx / .pptx / .doc / .xls / .ppt 文字（自己读 zip + xml） |
| `src/shot-agent.js` | 镜头编排：分镜规则切分、计划校验、画布节点构建、账号分配 |
| `src/agent-core.js` | 早期的工具循环原型（保留作对照） |
| `src/chatgpt-web.js` | ChatGPT 网页版反代（登录窗口 + 读取 accessToken 的探针 + SSE 解析，实验性） |

## 它怎么工作的（几个要点）

**工具调用循环**
模型返回 `tool_calls` → 本地执行工具 → 把结果塞回消息 → 再问模型，最多 24 轮。
回复走「非流式 + 本地打字机」：拿整段回复后按帧显示（比流式稳，不会断尾）。

**技能系统**
技能 = 磁盘目录（`SKILL.md` + 引用文件）。索引进系统提示；命中后先 `skill(name)` 加载全文，
再用 `read_file(rel)` 读它引用的文件（路径限制在该技能根内）。
优先级：用户要求 > 技能流程 > 模型自己的习惯。

**多厂商模型**
- DeepSeek / OpenAI / Google(Gemini OpenAI 兼容端点) / 自定义 → `/chat/completions`
- Anthropic → `/v1/messages`（请求和工具调用做了格式转换）
- 思考强度：OpenAI o 系 → `reasoning_effort`；Claude → `thinking.budget_tokens`
- 每个厂商的 Key 分开存（调用方加密保存）

**附件**
文档 → 读成文本拼进对话；图片 → 交给宿主放到画布当参考图（纯文本模型看不了像素）。

## 怎么接进你自己的宿主

这几个文件都是**渲染进程模块**，依赖一个宿主对象（Electron preload 暴露）：
`window.doubaoDesk.agent`。接口清单见 `src/agent-ui.js` 顶部注释（llm / llmGet / llmSet /
modelsProviders / modelsList / skills* / fs* / attach* 等）。

最小的接法：

```js
// preload.js（只是示意，按你自己的 IPC 实现）
contextBridge.exposeInMainWorld('doubaoDesk', {
  agent: {
    llm: (arg) => ipcRenderer.invoke('agent:llm', arg),
    llmGet: () => ipcRenderer.invoke('agent:llm:get'),
    llmSet: (arg) => ipcRenderer.invoke('agent:llm:set', arg),
    modelsProviders: () => ipcRenderer.invoke('agent:models:providers'),
    modelsList: (arg) => ipcRenderer.invoke('agent:models:list', arg),
    // skills* / fs* / attach* 同理由宿主实现
  }
});
```

模型调用那层推荐直接用 `src/agent-models.js`：
`require('./agent-models').chat({ provider, model, apiKey, messages, tools, reasoning })`。

## 不包含的内容（留在主项目）

- 豆包 / dola 的协议实现（生成、无水印、4K 超清）
- 账号隔离窗口、指纹、授权与打包脚本
- 授权后端
- 打包好的安装包

## 许可

MIT，见 `LICENSE`。

## 说明

本项目与字节跳动 / 豆包无关，是第三方桌面端工具。
请在使用中遵守你所在地法律法规与平台条款。
