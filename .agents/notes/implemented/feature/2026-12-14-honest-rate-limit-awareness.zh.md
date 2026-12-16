# Agent Note: 如实感知速率限制并在重置时继续

Status: implemented

[English](2026-12-14-honest-rate-limit-awareness.md) | 中文

## 问题

提供方因速率限制或配额拒绝请求时，往往会说明限额何时重置，但 Chat 只显示一条红色失败行：`RATE_LIMIT` 显示提供方原始文本，没有重置时间，全局提示也只针对 `QUOTA` 和 `ACCOUNT_QUOTA`。`squid-llm-retry` 会等待较短的提供方延迟；更长的延迟会结束轮次，并把延迟记录在 `LlmFailure.providerRetryAfterMs` 中，但没有客户端读取它。pi-ai 适配器从不填写 `status`、`providerRetryAfterMs` 或 `requestId`，因为 pi-ai 把提供方错误压平为消息字符串，而其基于 SDK 的 API 只在响应成功后才调用 `onResponse`，尽管[有界请求恢复决策](../architecture/2026-06-21-bounded-llm-request-recovery.zh.md)要求适配器提取这些事实。用户只能猜测何时重试，再回来输入“继续”。

## 决策

[规格 llm/0001](../../../../specs/llm/0001-honest-rate-limit-awareness.md) 负责验收标准；本笔记记录实际交付的形态。

### 提供方事实

[`squid-llm`](../../../../packages/llm/llm/README.zh.md) 中的 `parseProviderHeaders` 先读取 `retry-after-ms`，再把 `retry-after` 按秒数或 HTTP 日期读取，只保留正的有限延迟，并返回第一个请求 id 请求头。DeepSeek 传输层和 pi-ai 适配器共用它。对于把 `options.fetch` 交给其 HTTP 客户端的 pi-ai 1.0.2 API，[`squid-llm-pi-ai`](../../../../packages/llm/llm-pi-ai/README.zh.md) 为每个请求传入一个观察用的 `fetch`。它在调用时才读取 `globalThis.fetch`，因此 `squid-http-proxy` 安装的 dispatcher 仍会路由该请求；它原样返回 `Response`，并记录最近一次失败响应的状态、延迟和请求 id。`mapStopReason` 合并这些事实，并按 DeepSeek 传输层的顺序根据记录的状态选择错误代码。允许列表之外的 API 不会收到 `fetch`，行为与之前相同。

### 显示

`TurnErrorNode.resetAt` 是 `turn/end` 时间加上 `providerRetryAfterMs`，以宿主时钟计，仅适用于延迟为正的有限数的 `RATE_LIMIT`、`QUOTA` 和 `ACCOUNT_QUOTA` 失败。[`ui-chat`](../../../../packages/client/ui-chat/README.zh.md) 中的失败行和全局提示按 `<html lang>` 语言把它格式化到分钟，落在另一个本地日期时同时显示日期。`RATE_LIMIT` 获得本地化文案并加入仅限实时的提示；`ui-settings-account` 仍只认领 `ACCOUNT_QUOTA`。没有任何显示路径需要新事件，因为 `turn/end` 已经包含这两个输入。

### 重置时继续

[`squid-llm-limit-resume`](../../../../packages/llm/llm-limit-resume/README.zh.md) 是一个宿主插件，由 `web-app` bundle 在 `schedule` 之后挂载。它的模式为 `off`、`ask`（默认）或 `auto`。从浏览器安全的 `./client` 子路径导出的同一条资格规则同时服务于该插件、其 `llmLimitResume` Remote 和客户端：会话是顶层会话，失败的轮次是其最新轮次，错误代码在 `codes` 中，提供方报告的延迟不超过 `maxDelayMs`，且没有待执行的继续。待执行的继续会在检查模式之前报告，因此它在任何模式下都保持可见、可取消。

每次继续都是一个携带所配置标题和提示词的 `schedule` 任务，因此它在宿主重启后仍然有效，出现在自动化任务页面上，并参与归档准入。插件把 `llm/limit-resume-scheduled`（带 `trigger: 'ask' | 'auto'`）和 `llm/limit-resume-cancelled`（原因为 `user-message`、`user-cancel`、`archived` 或 `task-missing`）记录为普通会话事件，并把它们折叠进 `llmLimitResume` 会话投影。它在自己的异步续体中按 FIFO 顺序运行同一会话的所有操作，从不在 `session/event` 分发内部运行，因为 `Session.append` 会拒绝重入追加。`auto` 对每个轮次最多安排一次，并在最近一条用户消息之后出现 `maxConsecutiveResumes` 次未取消的继续时停止。

[`squid-client-ui-llm-limits`](../../../../packages/client/ui-llm-limits/README.zh.md) 承担客户端部分：`settings.models.footer` 上的模式卡片，以及一个 `conversation.chat.turn-error-actions` 条目，两者都只在宿主提供 `llm-limit-resume` 命名空间时注册。该条目对投影视图应用同一条规则。在 `auto` 模式下，它会先等待两秒让宿主自行安排，再提供点击，因为对于宿主在重启之前或切换到 `auto` 之前就已见过的失败，宿主不会安排任何继续。`ui-chat` 把失败行的时间格式化函数作为 `formatTime` 所有者属性传入，因此操作与失败行显示相同的时间。

## 考虑过的替代方案

**在失败时写入携带重置时间的事件。** `turn/end` 已经包含事件时间和延迟；第二个事件会重复这两者。

**pi-ai `onResponse`。** 其基于 SDK 的 API 只在响应成功后才调用它，因此它看不到 429。观察用的 `fetch` 以同样方式处理允许列表中的每个 API。

**从 pi-ai 错误文本中解析延迟。** 该文本不包含响应头。

**由插件持有的计时器。** 它会在宿主重启时丢失，在自动化任务页面上不可见，也不参与归档准入，而这些 `schedule` 都已提供。

**`ignorable` 插件记录。** 只有 `packages/experimental/` 可以写入它们，而迁移只会尽力保留它们。该功能随 `web-app` 交付，因此其事件是普通成员，作为同版本变更记录。

**把 `ui-chat` 的格式化函数导入 `ui-llm-limits`。** 客户端 bundle 纯净性检查会拒绝客户端功能包之间的运行时导入；所有者属性让格式化函数只有一份。

**在 `auto` 模式下从不提供点击的客户端。** 宿主重启之后，或在失败之后才切换到 `auto` 时，失败行将什么也不提供。等待期接受在较慢的宿主上短暂多出一个按钮，而点击它会返回待执行的继续，不会再安排第二个。

## 后果

用户能看到限额何时重置，无需盯着时钟就能继续；pi-ai 失败在 `turn/end` 上携带与 DeepSeek 失败相同的事实，适用于所有 profile。继续会在用户可能不在场时发送模型请求；它由用户引起，因为默认是 `ask`，而 `auto` 需要主动开启，[隐私](../../../../docs/privacy.zh.md)在模型请求下说明了这一点。早于本次变更的构建会拒绝包含这些新事件的会话，而这些事件只在安排或取消继续时写入。继续需要提供方报告的延迟，因此没有重置请求头的配额错误不会提供继续。投递至少发生一次，因此默认提示词可以安全地重复。规格 llm/0002 会在同一张 `ui-llm-limits` 卡片中加入自己的部分。

## 测试

每条验收标准都有一个名称带有其 id 的测试。`provider-headers.spec.ts`、`limit-facts.spec.ts`（pi-ai 对接返回 429 的 `squid-llm-mock-server`）、`sdk-options.spec.ts` 和 `egress.spec.ts` 覆盖提供方事实。`ui-chat` 和 `ui-settings-account` 的客户端测试覆盖显示和提示。`llm-limit-resume` 中的 `schedule.spec.ts`、`cancel.spec.ts` 和 `delivery.spec.ts`，以及 `ui-llm-limits` 的客户端测试，覆盖安排、取消、经由真实 schedule 运行时的投递，以及失败行上的操作。Web 快照 `rate-limit-reset` 和 `limit-resume` 在发布的组合中从手工编写的会话渲染失败行；后者先点击继续按钮再点击取消，并检查 schedule 任务和两个事件。计划中的会话快照 `limit-resume-auto` 推迟实现：只有 `web-app` 挂载 `schedule`，因此由 `delivery.spec.ts` 覆盖自动投递。
