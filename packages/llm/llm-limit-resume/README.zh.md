---
description: "在提供方报告的速率限制或配额重置时间继续对话：选择 off、ask 或 auto 模式，设置延迟上限与连续继续上限，或排查未能安排、投递或取消的继续。"
kind: "package-reference"
---

# @squidharness/squid-llm-limit-resume

[English](README.md) | 中文

## 概述

在提供方报告的速率限制或配额重置时间继续对话，无需盯着时钟手动重试。`ask` 模式（默认）在失败行提供一次点击；`auto` 无需点击即安排继续，但在两条用户消息之间有上限；`off` 从不安排。每次继续都是一个宿主 schedule 任务，因此重启后仍然有效，并出现在自动化任务页面。提供方必须报告重置延迟，subagent 会话从不获得继续。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

随产品交付的 Web 组合在 schedule 之后挂载本服务；[`@squidharness/squid-client-ui-llm-limits`](../../client/ui-llm-limits/README.zh.md) 提供模型设置中的模式控件与失败行上的按钮。

### 何时选择

当提供方报告其限制何时重置时选择本包：失败的代码在 `codes` 中，且其 `providerRetryAfterMs` 为正的有限值。pi-ai 观察型 `fetch` 与 DeepSeek 传输层会从提供方响应头读取该延迟（[失败事实](../llm/README.zh.md)）。没有延迟的失败不提供继续，用户只能手动重试。本服务需要 `sessions`、`sessionProjections`、`schedule` 与 `sessionController` 服务，因此只在带会话控制器与 schedule 的宿主组合中运行。

### 最小配置

```yaml
- id: llm-limit-resume
  name: '@squidharness/squid-llm-limit-resume'
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `mode` | `ask` | `ask` 在失败行提供按钮，`auto` 无需点击即安排，`off` 从不安排 |
| `codes` | `RATE_LIMIT`、`QUOTA`、`ACCOUNT_QUOTA` | 可以获得继续的失败代码；非空，不含重复或空代码 |
| `resumePrompt` | [模型体验](#model-experience)中的提示词 | 在重置时间投递的消息；不能为空白，且投递两次也安全 |
| `resumeTitle` | `Resume after provider limit` | 自动化任务页面中的任务名称；不能为空白，最多 120 个字符 |
| `maxConsecutiveResumes` | `3` | 自最近一条用户消息以来未取消的继续达到此数后 `auto` 停止；至少为 1 的整数 |
| `maxDelayMs` | `86400000`（24 小时） | 可以获得继续的最长提供方延迟；至少为 1 的安全整数 |

每个字段无需重新挂载，在下一次判断时生效。本服务关闭自动设置页面，因为客户端包渲染模式控件。生成的[配置目录](../../../docs/config-catalog.zh.md#squidharnesssquid-llm-limit-resume)是每个受支持字段的穷尽式真源。

### 资格与安排

一个轮次可以获得继续的条件是：其会话为顶层会话（既不是 `origin: 'subagent'`，`delegationDepth` 也不为正），该轮次是会话的最新轮次，模式不是 `off`，失败代码在 `codes` 中，且提供方延迟已知并不超过 `maxDelayMs`。重置时间是 `turn/end` 时间加上该延迟。同一规则通过 `./client` 入口交付给客户端，因此只有宿主会接受点击时，失败行才显示按钮。

点击调用 `llmLimitResume` Remote 方法 `schedule({ sessionId, turn })`。它为新的继续返回 `{ resumeId, at }`，或返回该轮次已待定的继续；不符合资格的轮次以 `limit-resume/not-eligible` 拒绝，`reason` 为 `off`、`subagent`、`not-latest`、`code`、`no-reset-time` 或 `too-far`，未知会话以会话控制器的错误拒绝。在 `auto` 中，本服务在 `turn/end` 本身时安排，每个轮次最多一次，直到自最近一条用户消息以来已记录 `maxConsecutiveResumes` 次未取消的继续；超过上限，或用户取消过其继续的轮次，失败行改为提供点击。

继续是一个标题为 `resumeTitle`、投递 `resumePrompt` 的一次性 schedule 任务；距离不足一秒的重置会提前安排为一秒之后。到达该时间时，schedule 以来自 `schedule` 生产方的用户角色消息投递提示词，并开始新的轮次。每次继续都记录 `llm/limit-resume-scheduled`，带有其 `trigger`（`ask` 或 `auto`）与提供方失败。

### 取消

当用户发送消息、点击取消（`cancel({ sessionId, resumeId })`，返回 `{ cancelled: true }`），或归档会话并停止其任务时，待定的继续不投递即结束；本服务删除任务（或由归档删除），并以原因 `user-message`、`user-cancel` 或 `archived` 记录 `llm/limit-resume-cancelled`。在别处移除的任务（在自动化任务页面中，或在会话未加载时被归档移除）会在本服务观察到 `schedule/changed` 或加载会话时记录为 `task-missing`，前提是之后没有开始新的轮次。fork 继承历史但不继承任务，因此继承来的待定继续在 fork 中变为 `task-missing`。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

### 设计理念

会话日志是每个决定的记录。`llmLimitResume` 投影把 `turn/start`、`turn/end`、用户消息与两个继续事件折叠为服务读取的宿主状态，以及客户端读取的视图：最新轮次、其失败与延迟、待定的继续、最近一次获得继续的轮次，以及自最近一条用户消息以来未取消的继续数。schedule 拥有计时器、自动化任务页面上的任务行与投递；本包从不自行投递消息。

### 顺序

每个监听器与 Remote 调用都在逐会话队列中运行。因此取消永远不会越过它所取消的安排，每次追加都发生在触发它的 `session/event` 分发之外。归档会在 schedule 自身的任务删除触发 `task-missing` 检查之前把 `archived` 记录入队，因此用户造成的原因排在前面。会话离开存储后，已入队的操作被跳过；失败的操作记录为警告；卸载会等待各队列排空。

### 任务查询

任务是活动、已投递还是已消失，都从 schedule 目录读取，并同时匹配任务 id 与会话 id。正是这一匹配让 fork 不会接管父会话的任务；而活动状态让用户消息即使在日志中位于 `turn/start` 之后，也能取消继续。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 服务、`Config`、`llmLimitResume` Remote、监听器与逐会话队列 |
| [`src/projection.ts`](src/projection.ts) | `llmLimitResume` 折叠及其状态与视图 schema |
| [`src/rule.ts`](src/rule.ts) | 与客户端共享的资格与自动安排规则 |
| [`src/types.ts`](src/types.ts) | 浏览器安全的类型，以及事件、投影与 Remote 错误声明 |
| [`src/client.ts`](src/client.ts) | 客户端入口：共享规则与类型 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Schedule](../../schedule/schedule/README.zh.md)——每次继续使用的任务存储、投递与任务目录。
- [LLM 限制客户端](../../client/ui-llm-limits/README.zh.md)——模式控件与失败行按钮。
- [Chat](../../client/ui-chat/README.zh.md)——失败行、其重置时间与 `conversation.chat.turn-error-actions` 插槽。
- [LLM 运行时](../llm/README.zh.md)——`LlmFailure` 与 `providerRetryAfterMs` 背后的共享提供方响应头解析器。
- [诚实的速率限制感知](../../../.agents/notes/implemented/feature/2026-12-14-honest-rate-limit-awareness.zh.md)——为什么继续经由 schedule，以及为什么默认是 `ask`。

-----

<a id="model-experience"></a>
## 模型体验

### 重置时间的继续消息

#### 模型看到什么

投递的继续是一条来自 `schedule` 生产方的用户角色消息：schedule 的[一次性框架](../../schedule/schedule/README.zh.md#model-experience)，后接任务 id、发生时间，以及作为提醒提示词的 `resumePrompt`。被取消或从未安排的继续不发送任何内容。默认 `resumePrompt` 如下。

##### 默认继续提示词

```markdown
The provider limit that stopped the previous turn has reset. Continue the task from where it stopped. Do only the work that is still unfinished; if everything is already done, say so briefly and stop.
```

#### Token 影响

每次投递的继续加入 schedule 的固定框架与提示词，并开始一个模型轮次。`ask` 只在点击后投递，`auto` 在两条用户消息之间最多投递 `maxConsecutiveResumes` 次，`off` 不增加任何内容。两个继续事件留在会话日志中，从不进入模型请求。

#### KV Cache 影响

继续消息追加到会话历史并保留之前的消息，因此现有请求前缀仍可重用。安排与取消继续不改变任何请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些约束来自提供方报告的内容与 schedule 的投递保证。

- **继续需要提供方报告的延迟**——没有 `providerRetryAfterMs` 的失败（例如响应中不带重置响应头的配额错误）不提供继续。
- **继续可能投递两次**——schedule 至少投递一次，因此在会话 flush 与任务写入之间崩溃会重复该消息；默认提示词要求模型在没有剩余工作时停止。
- **继续在非用户消息的轮次后仍然保留**——另一个开始轮次的定时提醒会让继续保持待定，它仍会投递。
- **取消可能输给投递的竞态**——在 schedule 投递之前一刻读到任务仍为活动的取消，会为一条已发送的消息返回 `cancelled: true`。
- **上限计数的是继续而不是失败**——即使继续的轮次已成功，它仍计入 `maxConsecutiveResumes`，直到用户发送消息。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
