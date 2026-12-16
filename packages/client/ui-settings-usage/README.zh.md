---
description: "squid Web 客户端设置中的用量页：来自 Host usage Remote 的本地 token 总量、每日热力图、连续天数和按模型的效率。"
kind: "package-reference"
---

# @squidharness/squid-client-ui-settings-usage

[English](README.md) | 中文

## 概述

打开**设置 → 用量**（位于技能之后），查看本机所有会话使用的 token：今天和本周的总量、84 天热力图、有用量日期的当前与最长连续天数、缓存命中率、输出速度和首 token 时间，以及每个提供方和模型一行的明细。所有数据由 Host 从本地会话日志计算；本包只负责呈现。只要 Host 提供 `usage` Remote 命名空间，该页就存在。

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

每次打开该页时，它都会按浏览器时区请求一份新的汇总。**今天**和**本周**显示总 token 数和请求数。热力图以 12 个周列显示 84 个本地日期；每个格子的无障碍名称给出日期和总量。**效率**显示缓存命中率（缓存读取 ÷（输入 + 缓存读取））、以每秒 token 计的输出速度和平均首 token 时间，悬停或聚焦时显示各自公式，没有可测量数据时显示“—”。**模型**表按提供方和模型列出请求数以及输入、输出、推理、缓存读取、缓存写入和总 token 数，压缩单独成行。Host 为较早的会话建立索引时，该页会显示剩余数量，并在每个会话完成后刷新。[用量指南](../../../docs/user/guide/usage.zh.md)说明了 token 的计数方式。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

Host 部分是一个空的 `apply`，仅用于让本包拥有一个 Loader 条目。浏览器部分注入 `remote.usage`，因此只有在 Host 提供该命名空间时才会激活，并以顺序 30 把 `UsageSection` 注册到 `settings.section` 插槽。`UsageController` 以浏览器的 IANA 时区和 `Date.now()` 调用 `usage.summary`，同一时间最多一个请求在途、一个请求排队，并且只有在该页首次加载之后，才会在收到转发的 `usage/updated` 事件和 `connection/reset` 时重新获取，因此用户打开该页之前不会要求 Host 建立索引。`usageEfficiency` 根据 Host 的计数器推导三个比率。token 数值使用 `ui-primitives` 中与语言无关的辅助函数和共享的千、百万单位词；该页的文案位于其 `settings.usage` 词典中。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [session-usage](../../session/session-usage/README.zh.md) — 该页读取的 Host 账本和 `usage` Remote。
- [ui-settings](../ui-settings/README.zh.md) — 设置外壳及其 `settings.section` 插槽。
- [ui-primitives](../ui-primitives/README.zh.md) — 该页使用的 token 格式化函数和 Tooltip。

-----

<a id="model-experience"></a>
## 模型体验

无，本包是浏览器端设置界面，不注册任何模型界面。

#### KV 缓存影响

无；本包既不组装也不发送提供方请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **没有费用、导出或筛选** — 该页只显示 token；价格、导出以及工作区或日期范围筛选不在规格 session/0002 的范围内。
- **周列不对齐星期** — 热力图把截至今天的 84 天按连续 7 天分组，因此每列从今天的下一个星期几开始。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
