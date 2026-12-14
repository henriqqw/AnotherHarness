---
description: "ctx.web 的 SearXNG 搜索提供方：部署方如何通过自行托管的 SearXNG 元搜索实例搜索 web，无需 API 密钥。"
kind: "package-reference"
---

# @anotherharness/ah-web-search-searxng

[English](README.md) | 中文

## 概述

有了 `ah-web-search-searxng`，harness 可以通过 SearXNG 元搜索实例（通常由你自行托管）搜索 web，无需 API 密钥或厂商账号。当部署能访问一个提供 JSON 输出的实例，并希望由该实例的设置选择上游引擎时，选择它。结果携带实例返回的 snippet、标题与发布日期；没有 snippet 的结果会被丢弃。提供方不检查实例是否在运行，因此实例不可达时每次搜索都会失败。面向模型的 `web_search` 工具位于 `ah-tool-web`。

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

当部署能访问 SearXNG 实例、希望无需 API 密钥即可搜索 web，并由实例的引擎设置决定由哪些上游引擎作答时，选择此后端。提供方请求 `format=json`，因此实例必须在其 `settings.yml` 的 `search.formats` 下列出 `json`。仓库中的 [docker/searxng.yml](../../../docker/searxng.yml) Compose 文件在默认基址 `127.0.0.1:8888` 上发布一个实例，其[设置文件](../../../docker/searxng-config/settings.yml)启用了 `json`。没有可访问的实例时，请选择基于密钥的后端，例如 [`ah-web-search-exa`](../web-search-exa/README.zh.md)。

### 最小配置

加载 web 服务与本提供方；`baseURL`、`categories` 与 `language` 依次回退到启动环境变量和与本地实例匹配的默认值，已配置的值优先于对应变量。

```yaml
- name: '@anotherharness/ah-web'
- name: '@anotherharness/ah-web-search-searxng'
  config:
    baseURL: http://127.0.0.1:8888
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `baseURL` | `$SEARXNG_BASE_URL`，其次 `http://127.0.0.1:8888` | 实例基址；去掉一个末尾斜杠后追加 `/search`。无法解析时提供方不可用 |
| `categories` | `$SEARXNG_CATEGORIES`，其次 `general` | 每次搜索都发送的逗号分隔 SearXNG 分类，例如 `general,it,science` |
| `language` | `$SEARXNG_LANGUAGE`，其次 `all` | 每次搜索都发送的 SearXNG 语言，例如 `en`；`all` 表示任意语言 |
| `numResults` | （未设置） | 请求不含 `maxResults` 时使用的默认结果数；必须是正整数 |

[`src/index.ts`](src/index.ts) 声明了每个受支持字段及其 JSDoc。

### 搜索返回什么

每项 SearXNG 结果映射为 `WebSearchSource`：`url`、去除首尾空白的 `title`、作为 `snippet` 的去除首尾空白的 `content`，以及作为 `publishedAt` 的去除首尾空白的 `publishedDate`。`content` 为空白或缺失的结果会被丢弃，空白的标题与日期会被省略，来源保持实例给出的顺序且不去重。SearXNG `answers[]` 中第一个非空白字符串原样成为结果的 `content`。请求的 `maxResults` 优先于已配置的默认 `numResults`；由于 SearXNG 请求不携带结果数，提供方自行把映射后的来源截断到该上限，并在该上限移除了来源时设置 `truncated`。

### 失败与恢复

提供方失败以 `WebError` `WEB_PROVIDER_ERROR` 呈现：实例不可达、非 2xx 响应，以及无法解析为 JSON 或结果映射无法读取的响应体。中止请求以 `WEB_ABORTED` 呈现。网络失败与 HTTP 失败的消息会指明需要检查的基址。请求不携带凭据，并会跟随 HTTP 重定向。调用方根据错误码进行分流；面向模型的 `web_search` 工具会在自己的错误包装层内把失败呈现给模型。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

本节解释提供方背后的设计决策；可观察行为已在[使用本包](#use-this-package)中完整说明。

### 设计理念

该提供方是 SearXNG JSON 搜索 API 之上的薄适配器，遵循三条规则：

- **选择时不访问网络。** `available()` 只检查 `baseURL` 能否解析，因此提供方选择从不访问实例；实例是否可达要到第一次搜索才能确定。
- **只保留带 snippet 的来源。** 来源只从引擎的 `content` 获得 `snippet`；没有 `content` 的结果会被丢弃，因此模型收到的每个来源都带有文本。
- **在客户端限制结果数。** 请求不携带结果数，因此提供方自行把映射后的来源截断到 `maxResults`，并报告 `truncated`。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：配置 schema、启动环境回退、提供方注册 |
| [`src/provider.ts`](src/provider.ts) | `SearXNGSearchProvider`：请求分发、失败分类、结果映射 |
| [`src/types.ts`](src/types.ts) | SearXNG 协议类型：`SearXNGResponse`、`SearXNGResult` |

### 请求与映射流程

`search()` 发送 `GET {baseURL}/search`，以 `q` 携带查询，并附带 `format=json` 以及已配置的 `categories` 与 `language`，同时发送 `accept: application/json` 头和固定的 AnotherHarness `user-agent`；它会跟随重定向。非 2xx 状态会在读取响应体之前失败。解析后的 `results[]` 逐项映射，没有 snippet 的条目被丢弃，列表被截断到请求的 `maxResults`，请求未提供时使用 `numResults`；第一个非空白字符串答案成为 `content`。中止（名为 `AbortError` 的 `DOMException`）变为 `WEB_ABORTED`；其余情况变为 `WEB_PROVIDER_ERROR`。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当包级约定不够用时阅读以下页面。它们从共享类型逐步进入服务、面向模型的工具、设计依据与上游 API。

- [web 子系统](../../../docs/subsystems/web.zh.md)——搜索请求与结果类型、提供方可用性与错误码。
- [web 包映射](../README.zh.md)——web 包家族与各角色。
- [ah-web](../web/README.zh.md)——本提供方注册进入的 web 服务。
- [ah-tool-web](../tool-web/README.zh.md)——渲染本提供方来源的面向模型 `web_search` 工具。
- [web 能力 seam 决策](../../../.agents/notes/implemented/architecture/2026-06-24-web-capability-seam.zh.md)——搜索与抓取为何共用一项提供方选择服务。
- [SearXNG 文档](https://searxng.github.io/searxng/)——实例设置、引擎、分类，以及本提供方调用的搜索 API。

-----

<a id="model-experience"></a>
## 模型体验

通过 `ah-tool-web` 间接影响模型体验。该工具保留本提供方经 `maxResults` 限制的 URL、标题、snippet、发布日期与第一个字符串答案；如果发生失败，则会在消费方的错误包装层内保留原样错误消息 `SearXNG search aborted`、`SearXNG request failed — is SearXNG running at <base>? Error: <error>`、`SearXNG returned HTTP <status> — check the instance at <base>` 和 `SearXNG returned an unprocessable response: <error>`。

#### KV Cache 影响

不会直接导致 KV Cache 失效；请求前缀变更由上述消费方负责。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明提供方在哪些情况下不合适。它们是当前包约束。

- **选择从不检查实例**——`available()` 只解析 `baseURL`，而默认值总能解析，因此即使没有实例应答，已挂载的提供方仍可被选中；此后每次搜索都以 `WEB_PROVIDER_ERROR` 失败。若与另一个可用的搜索提供方一同挂载且未设置 `searchProvider`，选择会以 `WEB_PROVIDER_AMBIGUOUS` 失败。
- **`content` 为空白或缺失的结果会被整个丢弃**——没有可映射的 snippet，且请求不携带结果数，因此一次搜索返回的来源可能少于 `maxResults`。
- **分类与语言对整个部署统一生效**——每次搜索都发送已配置的 `categories` 与 `language`，请求无法更改它们；其他 SearXNG 搜索参数（例如 `engines`、`time_range`、`safesearch` 与 `pageno`）从不发送。
- **只有字符串答案会进入 `content`**——`answers[]` 中第一个非空白字符串成为 `content`，且不带来源 URL；非字符串答案、`infoboxes` 与 `suggestions` 会被丢弃。
- **JSON 响应体只做类型断言，不做校验**——没有 `results[]` 的响应体会产生空结果而非错误，没有 `url` 的结果仍会成为来源，而且只有映射读取的字段才可能让搜索以 `WEB_PROVIDER_ERROR` 失败。
- **按错误形状分类中止**——只有名为 `AbortError` 的 `DOMException` 才映射为 `WEB_ABORTED`；携带自定义原因的中止（例如 `ah-timeout` 的 `TimeoutReason`）会以 `WEB_PROVIDER_ERROR` 呈现，并带有 `is SearXNG running` 消息。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
