---
description: "选择对话在提供方限额后是否继续，并在失败的轮次上安排或取消继续；编辑模型组合和备用模型链，并查看会话正在使用的备用模型或组合条目。"
kind: "package-reference"
---

# @anotherharness/ah-client-ui-llm-limits

[English](README.md) | 中文

## 概述

在**设置 → 模型**中选择当提供方的速率限制或配额重置时对话是否继续：**关闭**、**询问**或**自动**。选择**询问**时，提供方报告了重置时间的最新失败轮次会提供**在 {time} 继续**；选择**自动**时，宿主无需点击即安排继续。已安排的继续会在该轮次上显示其时间和**取消**。该页面还可在提供方上方编辑模型**组合**，并在其下方编辑**其他模型的备用模型**链；输入框下方的标签会显示正在使用的备用模型。每个控件仅在宿主提供其配置（`llm-limit-resume` 或 `llm-fallback`）时出现。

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

Web bundle 将本配套插件与宿主 [`llm-limit-resume`](../../llm/llm-limit-resume/README.zh.md) 插件一同挂载；该插件负责资格判断、安排、取消和继续消息。

### 何时选择

只要宿主挂载了 `llm-limit-resume`，并且需要在浏览器中选择模式或对失败的轮次进行操作，就挂载本包。没有本包时宿主插件照常工作：由配置文件选择模式，自动模式照常安排，**自动化任务**页面照常列出并删除已安排的继续。

### 最小配置

本包没有自己的配置。Web bundle 用以下客户端行挂载它：

```yaml
- id: ui-llm-limits
  name: '@anotherharness/ah-client-ui-llm-limits'
```

模式卡片只通过共享配置表单修改宿主插件的 `mode` 字段。它显示宿主已接受的值，并立即保存每次选择；保存被拒绝或失败时保留已接受的模式并显示错误。只读客户端和尚未加载的表单无法修改它。其他字段仍在配置文件中，[配置目录](../../../docs/config-catalog.zh.md#anotherharnessah-llm-limit-resume)列出了这些字段。

### 继续操作

失败行上的操作根据会话的 `llmLimitResume` 投影视图和已接受的设置，应用与宿主相同的规则，因此按钮恰好在宿主会接受请求时出现：

- **在 {time} 继续** —— 该轮次是会话的最新轮次，其失败代码在 `codes` 中，提供方报告的延迟不超过 `maxDelayMs`，且该轮次没有待执行的继续。点击会调用 `llmLimitResume.schedule`；失败时保留按钮并显示错误。
- **自动模式** —— 当预期宿主会自行安排该轮次时，失败行会先等待两秒（`AUTO_GRACE_MS`）再提供点击。点击用于应对宿主已重启，或在失败之后才切换到自动模式的情况，此时宿主不会为已见过的失败安排任何继续。当连续次数达到上限，或该轮次之前的继续已被取消时，按钮会立即出现。
- **已安排在 {time} 继续**与**取消** —— 该轮次有待执行的继续。失败行在任何模式下都会显示它，因此切换到**关闭**之前安排的继续仍可取消。取消会调用 `llmLimitResume.cancel`；失败时保留取消按钮并显示错误。

两个时间都来自失败行自身的格式化函数，因此操作与失败行的重置时间显示一致。

### 组合

当宿主提供 [`llm-fallback`](../../llm/llm-fallback/README.zh.md) 配置时，**设置 → 模型** 以**组合**部分开头。每个组合是一张卡片，其条目以标签形式显示，每个标签旁有该提供方在本页最近一次**测试**或**全部检查**得到的健康状态点，卡片还带有**编辑**和包含**复制**与**删除**的 ⋯ 菜单。**新建组合**、**编辑**和**复制**会打开组合编辑对话框：名称；由名称派生的 id，在被编辑之前随名称变化，无效或已被占用时会被标记；以及从可搜索列表中选择的有序条目，列表包含除虚拟 `combo` 路由之外每个提供方的模型。条目可通过拖动或 Alt+上、Alt+下 调整顺序，只提供其模型的推理强度，显示其提供方的健康状态点，无法路由时会被标记。**保存**通过共享配置表单一次写入整个 `combos` 字段；保存被拒绝时对话框保持打开并显示错误。**删除**会先确认，然后把卡片隐藏在撤销提示之后，在提示结束或页面关闭时写入；**撤销**不写入任何内容。没有条目的组合会作为草稿保留。

### 备用模型

在提供方下方，折叠的**其他模型的备用模型**卡片用于编辑普通模型回退时使用的链。展开后，它按顺序列出回退链，每个条目带有**上移**、**下移**和**移除**，提供推理强度的模型还可选择强度，并有一个提供方与模型选择器用于添加条目。每次修改都通过共享配置表单写入整个 `chain` 字段；保存被拒绝或失败时保留已接受的回退链并显示错误。模型目录无法服务的条目会被标记：未配置的提供方、提供方未列出的模型，或模型不提供的推理强度。自身模型列表加载失败的提供方不会被标记。该卡片还可切换 `returnToPrimary` 和 `allowTextOnlyWithImages`，并以秒为单位设置 `defaultCooldownMs` 和 `maxCooldownMs`；每个控件都会立即写入其字段。

当备用模型正在为某个会话服务时，输入框下方的标签会根据会话的 `llmFallback` 投影视图，显示当前使用的模型以及原模型何时重试。当模型组合为会话服务时，标签显示组合名称和正在使用的条目；更靠前的条目处于冷却中时，还会显示它何时重试。备用模型链编辑器不会把 `combo` 路由列为可选提供方。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

### 设计理念

继续相关的条目在 `configForms.whileServed(['llm-limit-resume'])` 内注册，备用模型相关的条目在 `configForms.whileServed(['llm-fallback'])` 内注册。命名空间被提供，说明对应的宿主插件、其 Remote 和投影都已挂载，因此没有该插件的宿主不会显示它的任何控件。模式卡片是一个 `settings.models.footer` 条目；`ModePreference` 串行化写入，不发布乐观值。操作是一个会话作用域的 `conversation.chat.turn-error-actions` 条目，其 `inject` 把会话 id 绑定到两个 Remote 调用中。组件通过 `useProjection('llmLimitResume')` 读取视图，用 `formatTime` 所有者属性格式化时间，并从浏览器安全的 `@anotherharness/ah-llm-limit-resume/client` 通道导入规则，客户端 bundle 会内联该通道。组合部分是 `settings.models.top` 条目 `llm-fallback-combos`，备用模型卡片是第二个 `settings.models.footer` 条目；两者都读取页面的 `health` 所有者属性和会话 Remote 的模型目录，用 `chainEntryIssue` 检查条目，并通过 `FieldPreference` 写入整个字段，各自拥有独立的修改状态。标签是一个 `conversation.composer.dock` 条目，读取 `useProjection('llmFallback')`。

### 源码地图

| 文件 | 作用 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 命名空间被提供期间的注册、词典和 Remote 绑定。 |
| [`src/client/ModeCard.tsx`](src/client/ModeCard.tsx) | 模式控件及其提示。 |
| [`src/client/mode-preference.ts`](src/client/mode-preference.ts) | 有序的 `mode` 写入及其失败状态。 |
| [`src/client/ResumeAction.tsx`](src/client/ResumeAction.tsx) | 失败行按钮、等待期、待执行的继续和取消。 |
| [`src/client/CombosSection.tsx`](src/client/CombosSection.tsx) | 组合部分：卡片、健康状态标签、复制和延迟删除。 |
| [`src/client/ComboEditor.tsx`](src/client/ComboEditor.tsx) | 组合编辑对话框：名称、派生 id、可搜索的模型和有序条目。 |
| [`src/client/FallbackCard.tsx`](src/client/FallbackCard.tsx) | 折叠的备用模型卡片，包含回退链编辑器和高级字段。 |
| [`src/client/ChainEditor.tsx`](src/client/ChainEditor.tsx) | 回退链列表：排序、推理强度、添加行和目录标记。 |
| [`src/client/route-entries.ts`](src/client/route-entries.ts) | 有序路由列表的共享辅助函数。 |
| [`src/client/fallback-chain.ts`](src/client/fallback-chain.ts) | 目录检查、组合 id 规则，以及有序的 `chain`、`combos` 和高级字段写入。 |
| [`src/client/field-preference.ts`](src/client/field-preference.ts) | 单个宿主字段的有序写入及其失败状态。 |
| [`src/client/FallbackChip.tsx`](src/client/FallbackChip.tsx) | 显示当前备用模型的输入框标签。 |
| [`src/client/locales.ts`](src/client/locales.ts) | 英文和中文文案。 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [重置时继续](../../llm/llm-limit-resume/README.zh.md) —— 资格判断、安排、取消和继续消息。
- [聊天](../ui-chat/README.zh.md) —— 失败行、重置时间和 `conversation.chat.turn-error-actions` Slot。
- [设置表单](../ui-settings/README.zh.md) —— 宿主已接受的值和有序写入。
- [模型设置](../ui-settings-models/README.zh.md) —— 模型页面、其顶部和页脚 Slot，以及提供方健康状态。
- [如实感知速率限制](../../../.agents/notes/implemented/feature/2026-12-14-honest-rate-limit-awareness.zh.md) —— 本功能的 Agent Note。

-----

<a id="model-experience"></a>
## 模型体验

间接地，通过其按钮发起的 `llmLimitResume.schedule` 调用；宿主 [`llm-limit-resume`](../../llm/llm-limit-resume/README.zh.md#model-experience) 插件负责已安排任务投递的继续消息。

#### KV Cache 影响

本包没有直接影响；继续以宿主插件负责的追加消息到达模型，因此本包不替换任何先前的请求 token。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些约束来自浏览器对宿主自身安排所能知道的信息。

- **等待期是固定的** —— 在自动模式下，失败行等待两秒以等待宿主自行安排；较慢的宿主可能会让按钮短暂显示在自动继续旁边，此时点击会返回该待执行的继续，而不会再安排第二个。
- **这里只能修改模式** —— `codes`、`maxDelayMs`、`maxConsecutiveResumes` 以及继续的标题和提示词仍需要配置文件。
- **控件需要命名空间被提供** —— 未挂载 `llm-limit-resume` 或未提供其配置的宿主，既不显示卡片也不显示操作。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
