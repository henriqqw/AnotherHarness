---
description: "面向用户与维护者的回退执行器说明：让受限的模型请求在用户自己列出的路由上继续。"
kind: "package-reference"
---

# @squidharness/squid-llm-fallback

[English](README.md) | 中文

## 概述

挂载 `@squidharness/squid-llm-fallback` 后，遇到速率或配额限制的模型请求会在用户配置的有序回退链中第一个合格的路由上继续。切换发生在同一轮次、同一步骤内；主模型冷却结束后，之后的轮次会回到主模型；每次路由变化都是一个持久的 `llm/fallback` 事件，写在它所解释的请求之前。回退链默认为空，此时插件不起作用。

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

当用户持有多个提供方或模型的可用凭据，并希望受限请求换到其中另一个继续、而不是结束轮次时，挂载本插件。它只切换到用户列出的路由，按列出的顺序，并且只针对用户配置的失败 code。

### 何时选择

适用于不希望提供方限制中断对话的 agent（智能体）运行。如果每个请求都必须停留在同一路由上，就不要挂载它；此时只用 `squid-llm-retry` 继续恢复同一路由。直接调用 `ctx.llm.stream()` 的代码和进程外子代理不使用回退链。

### 最小配置

```yaml
- id: llm-fallback
  name: '@squidharness/squid-llm-fallback'
  config:
    chain:
      - { provider: deepseek-official, model: deepseek-chat }
      - { provider: my-openai, model: gpt-5-mini, reasoningEffort: low }
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `chain` | `[]` | 有序的 `{ provider, model, reasoningEffort? }` 路由；任意两项不能有相同的提供方和模型。 |
| `combos` | `[]` | 命名的 `{ id, name, entries }` 路由顺序，作为虚拟 `combo` 路由的模型 `<id>` 选择；`id` 匹配 `^[a-z0-9][a-z0-9-]{0,63}$` 且唯一，`name` 不为空白，条目遵循 `chain` 规则，没有条目的组合是不提供选择的草稿。`chain` 和组合条目都不能指向提供方 `combo`。 |
| `codes` | `RATE_LIMIT`、`QUOTA`、`ACCOUNT_QUOTA` | 触发回退的失败 code；非空且不重复。 |
| `defaultCooldownMs` | `300000` | 提供方未给出延迟时失败路由的冷却时间；不超过 `maxCooldownMs`。 |
| `maxCooldownMs` | `86400000` | 所有冷却时间的上限。 |
| `returnToPrimary` | `true` | 主模型冷却结束后，之后的轮次是否回到主模型。 |
| `allowTextOnlyWithImages` | `false` | 纯文本路由是否可以继续携带图片的请求。 |

所有字段都可热更新：修改在下一次决策时生效，无需重新挂载。Host 会在持久化前拒绝重复的路由、空或重复的 code 以及非正的时长；`defaultCooldownMs` 大于 `maxCooldownMs` 会导致加载失败，而越过该界限的热更新会被截断到最大值。

### 你可以观察到什么

一次切换会追加 `phase: switched` 的 `llm/fallback`，记录失败的路由、新路由、保存的主模型、失败信息、失败路由的冷却结束时间，以及每个被跳过的链条目及其原因（`cooling`、`unroutable`、`context-window` 或 `image-input`）。loop 随后记录新路由的 `request/header` 和 `request/context`。之后某个轮次的第一步若发现主模型已冷却结束，会在其请求前写入 `phase: restored`。没有合格条目时，一个 `phase: exhausted` 事件列出所有条目，轮次以原始失败结束。`llmFallback` 投影提供当前路由、主模型以及主模型何时再次尝试。

当 `combos` 非空时，插件注册虚拟 `combo` 路由（`LlmProviderInfo.virtual`），为每个有条目的组合列出一个模型；热更新会替换路由集合。组合会话的请求发往第一个未冷却且未被任何跳过原因排除的条目。服务条目变化时会在请求前追加 `phase: routed` 的 `llm/combo`；配置的失败会追加 `phase: switched` 并在下一个条目上重试同一步骤；没有合格条目时追加 `phase: exhausted`：在准备请求时轮次以 `COMBO_EXHAUSTED` 结束，失败之后则以原始失败结束。组合从不查询 `chain`，`returnToPrimary` 也不适用于组合。投影的 `combo` 视图给出组合、其服务条目，以及被跳过的冷却条目中最早的恢复时间。

### 失败与恢复

插件先询问 `agent/request-error` waterfall 的其余部分，并保留任何下游的 `retry`。对于 `retryPolicy.mode` 为 `always` 的路由、不在 `codes` 中的 code 或空回退链，它不做任何事。用户显式选择模型会结束当前回退，并保留所有冷却时间。决策过程中取消或插件销毁不会写入事件。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

### 设计理念

用户的回退链是路由的唯一来源，会话日志是状态的唯一来源。插件从不写入 `model/selection` 或默认模型；它把主模型保存在自己的事件里，因此模型选择器通过 `request/header` 显示当前服务的路由，而投影记住要回到哪里。

### 源码地图

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 函数插件：Config、切换决策和三个监听器 |
| [`src/combo-route.ts`](src/combo-route.ts) | 虚拟 `combo` 路由适配器与组合查找 |
| [`src/policy.ts`](src/policy.ts) | `fallbackCooldownUntil` 与精确路由标识 |
| [`src/projection.ts`](src/projection.ts) | `llmFallback` 折叠及其客户端视图 |
| [`src/types.ts`](src/types.ts) | 浏览器安全的 `llm/fallback` 负载与视图类型 |
| [`src/brand.ts`](src/brand.ts) | `FallbackId` 与 `ComboId` 品牌类型 |

### 监听器位置

`agent/request-error` 先委托下游，再遍历回退链。`agent/request` 和 `system-prompt/assemble` 是 Host 级的前置监听器，因此运行在 Agent 级模型选择之外并看到其结果；它们只改写指向保存的主模型、当前路由或在当前步骤中已失败路由的提议，其他插件选择的路由原样通过。恢复只在之后某轮次第一步组装提示词时决定一次，并由该步骤的第一个请求执行。对组合而言，三个监听器共用同一个解析函数：指向 `combo/<id>`、组合当前服务条目或本步骤已失败条目的提议都会经由组合路由，组装后的 `provider` 和 `model` 变量指向同一解析选出的条目。

### 冷却

`fallbackCooldownUntil(failure, policy, now)` 对未配置的 code 返回 `undefined`，否则返回 `now` 加上提供方延迟；提供方延迟不是正的有限数时使用 `defaultCooldownMs`，结果截断到 `[0, maxCooldownMs]`。两种来源都截断，使所有冷却共用一个上限，包括热更新后大于最大值的默认值。冷却按会话记录，以提供方和模型为键。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [规范 llm/0002](../../../specs/llm/0002-user-configured-model-fallback.md)——验收标准与设计。
- [规范 llm/0003](../../../specs/llm/0003-named-model-combos.md)——命名模型组合。
- [用户配置的模型回退](../../../.agents/notes/implemented/feature/2026-12-14-user-configured-model-fallback.zh.md)——决策记录。
- [有界 LLM 请求恢复](../../../.agents/notes/implemented/architecture/2026-06-21-bounded-llm-request-recovery.zh.md)——本包所扩展的同路由恢复。
- [squid-llm-retry](../llm-retry/README.zh.md)——在回退之前运行的同路由重试执行器。

-----

<a id="model-experience"></a>
## 模型体验

### 路由变化

#### 模型看到什么

`llm/fallback` 事件对模型不可见。新路由收到同一份持久历史；它自己的 `request/header` 和 `request/context` 记录这次变化。从下一步开始，系统提示词的 `provider` 和 `model` 变量指向当前服务的路由；切换后的那次尝试仍携带为失败路由渲染的提示词。

#### Token 影响

切换后的请求在新路由上重复计入输入 token。回退链耗尽后，在主模型冷却期间，之后每个轮次会多付出一次失败请求。

#### KV Cache 影响

每次路由变化后提示词缓存都会重新开始，属于其他适配器的助手回放状态会被丢弃。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **冷却按会话记录**——新对话会在受限的主模型上付出一次失败请求。
- **只恢复主模型**——冷却已结束的较早链条目不会被重新提升。
- **能力检查有限**——只比较上下文窗口和图片输入；未知的容量从不导致跳过。
- **跨字段限制在加载时检查**——把 `defaultCooldownMs` 设得大于 `maxCooldownMs` 的热更新会被截断而不是拒绝，因为内置的 Schemastery 没有跨字段校验钩子。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

本开发备注是非权威的工作上下文：给维护者的说明和未决问题。已交付的行为和已接受的理由以上方各节、包代码和链接的 Agent Note 为准。

- 恢复决策依赖提示词组装发生在 `turn/start` 之后、`step/start` 之前；插件通过 `session/event` 跟踪这一位置，而不是读取日志。

</details>
