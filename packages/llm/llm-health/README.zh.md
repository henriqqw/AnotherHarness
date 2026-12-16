---
description: "面向维护者的显式、不花 token 的提供方健康检查与网站图标获取说明，用于组合或排查“设置 → 模型”背后的 providerHealth Remote。"
kind: "package-reference"
---

# @squidharness/squid-llm-health

[English](README.md) | 中文

## 概述

本包提供“设置 → 模型”上“测试”和“全部检查”按钮背后的 `providerHealth` Remote 命名空间。一次检查用该路由的凭据，向提供方路由自己的模型列表或密钥端点发送一个不花 token 的 `GET`，并报告可达性、延迟和模型数，或密钥被拒、速率限制、网络失败或没有可用检查。加载时、定时器上或注册表变化时都不会运行任何检查，结果只返回给调用方。当某个组合需要让用户在不花 token 的情况下检查提供方路由时，请使用本包。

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

把服务与 LLM 运行时挂载在一起。每条路由的适配器通过 `LlmAdapter.healthRequest` 构建请求；适配器不构建请求的路由报告 `unverifiable`。

### 组合

```yaml
- name: '@squidharness/squid-llm-health'
  config:
    concurrency: 4
    timeoutMs: 10000
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `concurrency` | 4 | 所有调用合计同时进行的检查数，1–16 |
| `timeoutMs` | 10000 | 从发送到读完回复正文的毫秒数，1000–60000 |

两个字段都是实时的：修改后下一次检查即生效，无需重新挂载。

### Remote

- `providerHealth.check({ provider })` 检查一条已注册路由，返回 `ProviderCheck`：路由、`checkedAt` 和 `result`。
- `providerHealth.checkAll({})` 按 `listProviders()` 的顺序检查每条非虚拟的已注册路由。
- `providerHealth.siteIcon({ provider })` 在用户点击时从路由端点的源获取 `/favicon.ico`，以 data URI 返回。Host 不保存它。

| 结果 | 何时 |
|---|---|
| `ok` | 2xx 回复可读作模型列表（附 `modelCount`）或密钥记录；未发送密钥或端点不检查密钥时 `keyVerified` 为 false |
| `auth` | 401 或 403（附 `status`），或路由需要但无法解析的凭据（不发送请求） |
| `rate-limited` | 429，提供方给出 `retry-after` 时附 `retryAfterMs` |
| `unreachable` | 没有回复；先超过 `timeoutMs` 时 `timedOut` 为 true |
| `unverifiable` | 路由没有不花 token 的检查（不发送请求），或端点回复 404 或 405 |
| `error` | 其他任何状态，或不是模型列表的 2xx 回复 |

### 失败与恢复

未注册或虚拟的路由以 `provider-health/unknown-provider` 失败。中止的调用方得到 `gateway/cancelled`；当没有调用方再等待时，请求本身也会中止。图标获取的失败包括 `provider-icon/not-found`（没有源、非 2xx 回复、跨源重定向或超过三次重定向）、`provider-icon/unsupported`（不是 PNG、ICO 或 SVG）、`provider-icon/too-large`（超过 64 KB）和 `provider-icon/unreachable`。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

### 设计理念

适配器负责端点和凭据；本包负责发送和分类。`ctx.llm.healthRequest` 不是 Remote 方法，因此携带凭据的请求头不会到达客户端，`ProviderCheck` 也不含任何请求头、URL 或正文。同一路由的并发检查共享一个请求，所有调用方的每次检查都经过同一个限流器。

### 源码地图

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | `ProviderHealthService`：Config、三个 Remote 方法、共享的进行中检查和凭据错误 |
| [`src/limiter.ts`](src/limiter.ts) | 先到先得的槽位，上限实时读取，等待可中止 |
| [`src/probe.ts`](src/probe.ts) | 一个带截止时间的无正文 `GET`，以及结果分类 |
| [`src/site-icon.ts`](src/site-icon.ts) | 不带凭据的图标获取、同源重定向、字节上限和格式识别 |
| [`src/types.ts`](src/types.ts) | 请求、结果和 Remote 错误详情 |

### 请求

请求只带适配器构建的请求头：模型请求会使用的凭据头、协议版本头（如有）和署名 `user-agent`。不跟随重定向，因此会重定向的端点报告带其状态的 `error`。延迟从发送计到收到响应头；读取正文计入 `timeoutMs`，超过 4 MiB 的模型列表报告 `error`。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [提供方健康检查规格](../../../specs/llm/0004-provider-health-check.md)——已接受的行为及其验收标准。
- [LLM 运行时包](../llm/README.zh.md)——`healthRequest` 适配器接缝和共享的列表读取器。
- [pi-ai 适配器包](../llm-pi-ai/README.zh.md)——pi-ai 路由如何选择检查方式。
- [隐私](../../../docs/privacy.zh.md)——提供方检查会发送什么。

-----

<a id="model-experience"></a>
## 模型体验

无，因为健康检查只发送用户要求的、不花 token 的列表或密钥请求，并把结果返回给设置页面；它不注册任何面向模型的内容。

#### KV Cache 影响

无；本包从不发送模型请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制界定了一次检查能证明什么。

- **列表只证明可达，不证明模型可用**——`ok` 的路由仍可能在请求它列出的模型或其密钥无权使用的模型时失败。
- **有些列表不检查密钥**——这类路由报告 `keyVerified: false`，错误的密钥要到第一次模型请求才显现。
- **没有历史**——结果只存在于发起检查的页面中；刷新或另开窗口都从空白开始。
- **图标只取 `/favicon.ico`**——在 HTML 中把图标声明在别处的网站会报告 `provider-icon/not-found`。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

llm/0003 的虚拟 `combo` 路由通过其 `listProviders()` 条目上的 `virtual: true` 字段识别；本包按结构读取该字段，因此不依赖那项改动。

</details>
