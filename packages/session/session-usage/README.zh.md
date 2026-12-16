---
description: "面向维护者的跨会话本地用量汇总说明，用于组合或排查用量面板的 Host 服务及其 usageLedger 投影单元。"
kind: "package-reference"
---

# @squidharness/squid-session-usage

[English](README.md) | 中文

## 概述

本包汇总所有本地会话中由提供方上报的 token 用量，并通过“设置 → 用量”读取的 `usage` Remote 命名空间提供结果。它注册仅限 Host 的 `usageLedger` 投影单元，把每个会话的日志折叠成按提供方和模型划分的逐小时行，并且从不向本机以外发送请求。当某个组合需要为全部对话显示合计、每日热力图、连续天数和逐模型数字时，请使用本包。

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

把服务与会话存储、投影注册表、投影缓存和会话查询服务挂载在一起。缺少其中任何一个时，服务保持挂起，客户端也就不显示“用量”分区。

### 组合

```yaml
- name: '@squidharness/squid-session-usage'
  config:
    backfillConcurrency: 2
    heatmapDays: 84
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `backfillConcurrency` | 2 | 建立索引时同时读取的已存储会话数，1–16 |
| `heatmapDays` | 84 | 热力图长度（本地日数），7–371 且为 7 的倍数 |

### 汇总

`usage.summary({ timeZone, asOf, period })` 接收一个 IANA 时区、客户端当前的纪元毫秒数，以及可选的 `period`：`7d`、`30d`、`84d`（默认）或 `all`。它返回今日、本周（本地周一 00:00 至今日）和全部时间的合计；截至今日的最近 7、30 或 84 个本地日（或全部日期）的 `periodTotals`；该时段内每种类型（`chat` 或 `compaction`）、提供方和模型各一行；`heatmapDays` 个本地日及其 0–4 级；活跃日的当前与最佳连续天数；以及索引覆盖情况（`sessions`、`pending`、`failed`）。Host 只返回计数器，客户端据此推导缓存命中率、输出速度和首 token 时间。

未知时区、未知时段或无效时刻会以 `gateway/bad-request` 拒绝，被中止的调用以 `gateway/cancelled` 拒绝。在线会话的一轮或独立压缩改变其账本后、每个会话索引完成后以及删除会话后，Host 都会发出 `usage/updated`；客户端随之重新获取。

### 失败与恢复

日志无法读取的会话会计为 `failed`，直到 Host 重启。写入已存储索引失败时会记录日志，只代价是之后重新读取一次；汇总不受影响。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

### 设计理念

账本是注册在 `ctx.sessionProjections` 上的纯折叠，没有 wire 视图，因此 `session.list` 和投影帧从不把它带到浏览器。投影缓存把它的行与其他单元一起存储，所以读取已存储会话不需要读日志。分叉会话的单元从其继承切点开始，因此父会话的用量只在父会话中计一次。

### 源码地图

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | `UsageService`：单元注册、`usage.summary` 方法、后台索引和 `usage/updated` |
| [`src/ledger.ts`](src/ledger.ts) | `usageLedger` 折叠：尝试结算与替换、路由、计时、压缩行 |
| [`src/summary.ts`](src/summary.ts) | 本地日、周一起始的周、时段、四分位热力图等级、连续天数和模型行 |
| [`src/types.ts`](src/types.ts) | 请求与汇总字段以及 `usage/updated` 事件 |

### 读取顺序

对每个列出的会话，服务依次读取：在线注册表单元、内存中保留的账本（索引所得或释放时的最终账本）、已存储的投影缓存行。三者都没有的会话为 `pending`。第一次汇总会启动一个队列，每次观察 `backfillConcurrency` 个会话，折叠账本，并通过 `coldSnapshot` 刷新已存储记录。只要没有账本引用变化，汇总结果就按时区和本地日期记忆复用。

### 折叠规则

- 一次尝试是一条带用量的 `assistant/message` 或 `assistant/attempt`。token-meter 规范化器校验其样本；被拒绝或缺失的样本只增加 `unmeasured`。
- 同一步在 `llm/retry-started` 之前的第二次结算会替换第一次，即使它在更早的小时。
- `assistant/message` 使用其消息路由；`assistant/attempt` 使用最近一条 `request/header` 的路由。两者都没有的行不带提供方和模型。
- 行按结算事件的 UTC 小时分键。每个 UTC 小时归入其第一分钟所在的本地日期。
- 首 token 时间为 `step/start` → 首个 token；解码为首个 token → 消息，仅当消息上报输出 token 时计入。
- 带用量的 `compaction/summary` 为其提供方和模型的压缩行增加一次请求。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [用量面板指南](../../../docs/user/guide/usage.zh.md)——设置分区显示什么以及如何解读。
- [会话投影子系统](../../../docs/subsystems/session-projection.zh.md)——驱动各单元的注册表。
- [投影缓存包](../session-projection-cache/README.zh.md)——零 I/O 读取所用的已存储行。

-----

<a id="model-experience"></a>
## 模型体验

无，因为用量服务把已写入日志的用量折叠成供设置使用的仅限 Host 的读模型，不注册任何面向模型的内容。

#### KV Cache 影响

无；本包从不组装或发送提供方请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明数字统计的范围。

- **只统计写入日志的用量**——智能体循环和压缩之外的模型调用（例如标题生成）以及失败的压缩调用不记录用量。
- **内置适配器不提供推理数字**——两个内置适配器都不上报推理 token，因此每一行都显示为无。
- **:30 和 :45 偏移会移动至多 45 分钟**——跨越本地午夜的那个小时中，后半部分的用量计入较早的一天。
- **账本状态随活跃小时增长**——一个每天活跃 8 小时、持续一年的会话，每个模型约有 3,000 行。
- **崩溃可能让已存储行落后一轮**——下次打开该会话时会替换该行。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
