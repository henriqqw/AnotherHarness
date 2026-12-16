---
description: "ctx.web 的 SearXNG 搜索提供方：部署方如何通过自行托管的 SearXNG 元搜索实例搜索 web，无需 API 密钥。"
kind: "package-reference"
---

# @squidharness/squid-web-search-searxng

[English](README.md) | 中文

## 概述

有了 `squid-web-search-searxng`，harness 可以通过 SearXNG 元搜索实例（通常由你自行托管）搜索 web，无需 API 密钥或厂商账号。当部署能访问一个提供 JSON 输出的实例，并希望由该实例的设置选择上游引擎时，选择它。结果携带实例返回的 snippet、标题与发布日期；没有 URL 或 snippet 的结果会被丢弃。提供方不检查实例是否在运行，因此实例不可达时每次搜索都会失败。面向模型的 `web_search` 工具位于 `squid-tool-web`。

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

在已加载 web 服务的组合中挂载本提供方；它以 `searxng` 搜索提供方身份注册，因此当它是唯一可用的搜索后端时，`ctx.web.search()` 会自动解析到它——也可以用 `searchProvider: searxng` 固定。

### 何时选择

当部署能访问 SearXNG 实例、希望无需 API 密钥即可搜索 web，并由实例的引擎设置决定由哪些上游引擎作答时，选择此后端。提供方请求 `format=json`，因此实例必须在其 `settings.yml` 的 `search.formats` 下列出 `json`。仓库中的 [docker/searxng.yml](../../../docker/searxng.yml) Compose 文件在默认基址 `127.0.0.1:8888` 上发布一个实例，其[设置文件](../../../docker/searxng-config/settings.yml)启用了 `json`。没有可访问的实例时，请选择基于密钥的后端，例如 [`squid-web-search-exa`](../web-search-exa/README.zh.md)。

### 最小配置

加载 web 服务与本提供方；`baseURL`、`categories` 与 `language` 依次回退到启动环境变量和与本地实例匹配的默认值，已配置的值优先于对应变量。

```yaml
- name: '@squidharness/squid-web'
- name: '@squidharness/squid-web-search-searxng'
  config:
    baseURL: http://127.0.0.1:8888
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `baseURL` | `$SEARXNG_BASE_URL`，其次 `http://127.0.0.1:8888` | 实例基址；去掉一个末尾斜杠后追加 `/search`。无法解析时提供方不可用 |
| `categories` | `$SEARXNG_CATEGORIES`，其次 `general` | 每次搜索都发送的逗号分隔 SearXNG 分类，例如 `general,it,science` |
| `language` | `$SEARXNG_LANGUAGE`，其次 `all` | 每次搜索都发送的 SearXNG 语言，例如 `en`；`all` 表示任意语言 |
| `numResults` | （未设置） | 请求不含 `maxResults` 时使用的默认结果数；必须是正整数 |
| `userAgent` | `Mozilla/5.0 (compatible)` | 每次搜索都发送的 `user-agent` 头；当实例前的代理或限流器按它过滤时设置。不是有效 HTTP 头值的值会让插件加载失败 |

[`src/index.ts`](src/index.ts) 声明了每个受支持字段及其 JSDoc。

### 搜索返回什么

每项 SearXNG 结果映射为 `WebSearchSource`：去除首尾空白的 `url`、去除首尾空白的 `title`、作为 `snippet` 的去除首尾空白的 `content`，以及作为 `publishedAt` 的去除首尾空白的 `publishedDate`。`url` 或 `content` 为空白或缺失的结果会被丢弃，空白的标题与日期会被省略，来源保持实例给出的顺序且不去重。SearXNG `answers[]` 中第一个非空白字符串原样成为结果的 `content`。请求的 `maxResults` 优先于已配置的默认 `numResults`；由于 SearXNG 请求不携带结果数，提供方自行把映射后的来源截断到该上限，并在该上限移除了来源时设置 `truncated`。

### 失败与恢复

提供方失败以 `WebError` `WEB_PROVIDER_ERROR` 呈现：实例不可达、非 2xx 响应，以及不符合 SearXNG JSON 格式的响应体。这类响应体无法解析为 JSON、缺少 `results` 数组，或者含有不是对象的 `results[]` 条目，或其 `url`、`title`、`content` 或 `publishedDate` 既不是字符串也不是 `null` 的条目；对于能够解析的响应体，消息会指明第一个无效的 JSON 路径，例如 `results.1.content`。取消（即调用方的信号在请求或响应体读取进行期间中止）以 `WEB_ABORTED` 呈现，无论信号携带什么原因，该原因（例如 `squid-timeout` 的 `TimeoutReason`）都会成为错误的 `cause`。网络失败与 HTTP 失败的消息会指明需要检查的基址。请求不携带凭据，并会跟随 HTTP 重定向。调用方根据错误码进行分流；面向模型的 `web_search` 工具会在自己的错误包装层内把失败呈现给模型。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本节解释提供方背后的设计决策；可观察行为已在[使用本包](#use-this-package)中完整说明。

### 设计理念

该提供方是 SearXNG JSON 搜索 API 之上的薄适配器，遵循四条规则：

- **选择时不访问网络。** `available()` 只检查 `baseURL` 能否解析，因此提供方选择从不访问实例；实例是否可达要到第一次搜索才能确定。
- **在协议边界校验。** 映射之前，响应体会按映射读取的字段进行校验，因此其他格式的响应体会让搜索失败，而不会被当作没有结果；映射不读取的字段可以自由变化。
- **只保留带链接和 snippet 的来源。** 来源需要 URL，并且只从引擎的 `content` 获得 `snippet`；缺少其中任一项的结果会被丢弃，因此模型收到的每个来源都带有链接和文本。
- **在客户端限制结果数。** 请求不携带结果数，因此提供方自行把映射后的来源截断到 `maxResults`，并报告 `truncated`。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：配置 schema、启动环境回退、`userAgent` 头检查、提供方注册 |
| [`src/provider.ts`](src/provider.ts) | `SearXNGSearchProvider`：请求分发、JSON 校验、失败分类、结果映射 |
| [`src/types.ts`](src/types.ts) | 经校验字段的 SearXNG 协议类型：`SearXNGResponse`、`SearXNGResult` |

### 请求与映射流程

`search()` 发送 `GET {baseURL}/search`，以 `q` 携带查询，并附带 `format=json` 以及已配置的 `categories` 与 `language`，同时发送 `accept: application/json` 头和已配置的 `user-agent`（默认为通用的 `Mozilla/5.0 (compatible)`）；它会跟随重定向。非 2xx 状态会在读取响应体之前失败。解析后的响应体用只覆盖映射所读字段的 zod schema 校验，因此其他字段从不会让搜索失败，`answers[]` 的条目也不做检查。`results[]` 逐项映射，没有 URL 或 snippet 的条目被丢弃，列表被截断到请求的 `maxResults`，请求未提供时使用 `numResults`；第一个非空白字符串答案成为 `content`。调用方的信号已中止时，请求或响应体读取的拒绝会变为 `WEB_ABORTED`，并以信号的原因作为 `cause`，因为信号携带原因时 `fetch` 以该原因拒绝，而不是以 `AbortError` 拒绝；其余情况变为 `WEB_PROVIDER_ERROR`。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当包级约定不够用时阅读以下页面。它们从共享类型逐步进入服务、面向模型的工具、设计依据与上游 API。

- [web 子系统](../../../docs/subsystems/web.zh.md)——搜索请求与结果类型、提供方可用性与错误码。
- [web 包映射](../README.zh.md)——web 包家族与各角色。
- [squid-web](../web/README.zh.md)——本提供方注册进入的 web 服务。
- [squid-tool-web](../tool-web/README.zh.md)——渲染本提供方来源的面向模型 `web_search` 工具。
- [web 能力 seam 决策](../../../.agents/notes/implemented/architecture/2026-06-24-web-capability-seam.zh.md)——搜索与抓取为何共用一项提供方选择服务。
- [SearXNG 文档](https://searxng.github.io/searxng/)——实例设置、引擎、分类，以及本提供方调用的搜索 API。

-----

<a id="model-experience"></a>
## 模型体验

通过 `squid-tool-web` 间接影响模型体验。该工具保留本提供方经 `maxResults` 限制的 URL、标题、snippet、发布日期与第一个字符串答案；如果发生失败，则会在消费方的错误包装层内保留原样错误消息 `SearXNG search aborted`、`SearXNG request failed — is SearXNG running at <base>? Error: <error>`、`SearXNG returned HTTP <status> — check the instance at <base>` 和 `SearXNG returned an unprocessable response: <error>`。

#### KV Cache 影响

不会直接导致 KV Cache 失效；请求前缀变更由上述消费方负责。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明提供方在哪些情况下不合适。它们是当前包约束。

- **选择从不检查实例**——`available()` 只解析 `baseURL`，而默认值总能解析，因此即使没有实例应答，已挂载的提供方仍可被选中；此后每次搜索都以 `WEB_PROVIDER_ERROR` 失败。若与另一个可用的搜索提供方一同挂载且未设置 `searchProvider`，选择会以 `WEB_PROVIDER_AMBIGUOUS` 失败。
- **没有 URL 或 snippet 的结果会被整个丢弃**——`url` 或 `content` 为空白或缺失时没有可映射的链接或 snippet，且请求不携带结果数，因此一次搜索返回的来源可能少于 `maxResults`。
- **分类与语言对整个部署统一生效**——每次搜索都发送已配置的 `categories` 与 `language`，请求无法更改它们；其他 SearXNG 搜索参数（例如 `engines`、`time_range`、`safesearch` 与 `pageno`）从不发送。
- **只有字符串答案会进入 `content`**——`answers[]` 中第一个非空白字符串成为 `content`，且不带来源 URL；非字符串答案、`infoboxes` 与 `suggestions` 会被丢弃。
- **读取字段的类型变化会让每次搜索失败**——响应体按 `url`、`title`、`content` 与 `publishedDate` 为字符串或 `null` 进行校验，因此改变其中任一类型的 SearXNG 版本或插件会让每次搜索以 `WEB_PROVIDER_ERROR` 失败，直到提供方更新；消息会指明该字段的 JSON 路径。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
