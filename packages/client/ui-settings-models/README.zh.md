---
description: "ah Web 客户端的模型设置与产品引导插件：提供商卡片与健康检查、API 密钥管理、模型列表与 DeepSeek 首次运行弹窗。"
kind: "package-reference"
---

# @anotherharness/ah-client-ui-settings-models

[English](README.md) | 中文

桌面端产品事件使用可选的[产品埋点服务](../product-analytics/README.zh.md)，不包含普通 Web 交互。

## 概述

`ah-client-ui-settings-models` 是 ah Web 客户端的 Models 设置页面：用户可以配置 API 密钥（以只写方式存入 profile 的凭据引用之下）、编辑每个提供商的模型列表、添加已知提供商或任意 OpenAI / Anthropic 兼容端点，并按需检查提供商；页面为每个提供商显示一张卡片，一次只展开一个编辑器。一个共享快照合并提供商目录、设置、模型目录与凭据。它还会引导首次使用的用户依次完成两个对话框——带版本号的预览通知，以及按条件出现的官方 DeepSeek 凭据步骤。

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

保存凭据或自定义提供方时保留已选模型。用户可在 composer 中选择可用模型。

提供方列表中 DeepSeek 账号排第一，DeepSeek 排第二；第三方提供方保留目录中的相对顺序。

从设置导航打开 Models 页面，依次可以看到注册在 `settings.models.top` 下的组合、每个已配置提供商一张卡片的**提供商**分区，以及注册在 `settings.models.footer` 下的条目。其配置键未在任何位置配置的整分节提供方会渲染为其展开的设置卡片，但仅限首次运行姿态，且仅持续到用户关闭该卡片为止。每一类卡片各自持有自己的展开状态，因此关掉其中一张绝不会丢弃另一张里的草稿。没有任何已配置提供商时，该分区显示空状态。

每张提供商卡片显示提供商图标（已存储的站点图标、内置标志或字母缩写）、显示名称、已知时的 base URL 主机与模型数量、一个状态圆点，以及**测试**、**编辑**和带**复制**与**移除**的 ⋯ 菜单。用户检查提供商之前，圆点显示凭据状态；检查之后显示检查结果。存在已存储目录错误的提供商仍会显示并附带诊断。添加操作只面向已注册的 settings 命名空间，因此不可用的命名空间不会留下无法打开编辑器的按钮。保存被拒绝时，编辑器保持打开并展示 Host 诊断。

应用设置并关闭编辑器后，当前提供商、settings 与凭据快照就绪时才显示保存状态。打开任一卡片的编辑器和打开添加提供商都会等待该刷新，期间 ⋯ 菜单保持禁用。新打开的 Models 区域或页面加载失败后的重试会等到 ready 快照后才挂载编辑器。后台刷新期间，只要编辑器仍挂载，已打开的草稿就会保留；页面加载失败或移除提供商可能会关闭它。

Host 配置 `credentialOnboarding` 默认为 `true`。Electron preload 标记会抑制自动凭证引导和 Web 欢迎须知；模型设置页与显式 API Key 编辑仍然可用。[账号插件](../ui-settings-account/README.zh.md#desktop-onboarding)负责 Desktop 引导。其他原生壳可以通过 `credentialOnboarding: false` 仅禁用凭证步骤。Host 通过 `webserver/index-inject` 发布这个公开的布尔值，Client 在注册弹窗前校验它。它是页面初始化数据，不是持久化的完成标记。

### API 密钥

API 密钥输入框初始为空，并通过 `autocomplete="new-password"` 请求浏览器不要自动填入已保存的登录密码。

编辑卡片上的主字段是单独一个 **API 密钥**输入框——页面从不询问环境变量名。键入的密钥经 `credentials.set` 以**只写**方式存入 profile 的引用之下，profile 没有引用时便派生 `<ROUTE>_API_KEY`，pi-ai profile 会把这次派生记录为 `apiKeyEnv`，因此 `cordis.patch.yml` 从不携带密钥值。为新的 pi-ai 提供商留空密钥会保存一个不带引用的 profile，从而保留提供商原生认证（例如 Bedrock 凭据链或 Vertex ADC）。只有确认引用的凭据已配置时，行才会以绿色实心点标示 API 密钥状态；只有确认具名引用缺失时，才会以红色实心点标示。「应用」成功后会发出本地无障碍状态消息，且绝不回显任何机密内容。

### 编辑提供商

收起的「自定义设置」折叠区承载精选的额外字段：两个家族都有 `baseURL`（deepseek 的占位符显示公共端点）、各适配器自己的模型目录，以及适配器未提供的 pi-ai 路由的**显示名称**与 **API 协议**。Profile `headers` 仍是 `cordis.patch.yml` 或 Cordis 配置中的部署配置，Models 页面不提供编辑器。Provider ID 保持固定：它是 settings 的键、其他每个 namespace 与每一条已记录会话引用的名字，也是页面读不回、因而搬不走的凭据引用词干。推理等级刻意不在可编辑字段之列：它是按模型的能力，提供商级的控件只可能被设成某些模型会拒绝的值。每个模型行可编辑 `id`、可选显示 `name`、可选 `contextWindow`/`maxTokens` 和输入类型；无关的模型字段在编辑后仍会保留。

`llm-deepseek` 的 DeepSeek 卡片编辑端点、凭据和模型目录。它使用 Messages，默认端点占位符为 `https://api.deepseek.com/anthropic`。

展开**自定义设置 → 模型选项**编辑模型。两个提供商家族共用相同的模型行布局、标签和图标：上下文窗口与最大输出 token 数分为两列，**输入类型**独占下一行，提供**文本**和**图片**复选框。未声明输入类型的模型行优先显示已安装模型的输入类型，其次是提供商默认值，最后回退为文本。已知 pi-ai 提供商会加载已安装目录，不向端点发送请求；打开模型行不会写入覆盖值。显式输入选择具有优先权，包括为视觉模型设置的仅文本覆盖。修改复选框会保存所选类型，且至少保留一种。DeepSeek 写入 `inputModalities`，pi-ai 写入 `input`。DeepSeek 取消勾选图片时，还会移除 `imagePixelBudget` 和 `imageMaxBytes`，因为适配器在没有图片输入时拒绝这些限制。在 `cordis.patch.yml` 中清除输入字段可恢复适配器继承；**恢复默认模型**会重置整个模型目录覆盖。仅声明上游模型实际能够处理的输入类型。

### 新增与删除提供商

**添加提供商**会打开一个分两步的对话框。第 1 步是尚无任何层配置的已知提供商网格，每项显示图标与显示名称（pi-ai catalog 路由显示 catalog 的名称，例如“Moonshot AI”）；`llm-pi-ai` 已挂载且声明了协议时，还会有**其他（OpenAI/Anthropic 兼容）**。选择已知提供商后，第 2 步在提供商编辑器上方显示其适配器报告的 base URL 与协议；**连接**保存 profile 与密钥，**返回**回到网格。**其他**要求填写名称、在用户编辑之前由名称派生的 **Provider ID**、base URL、在用户选择之前由 URL 猜测的协议（路径以 `/anthropic` 结尾或主机为 `anthropic.com` 时为 Anthropic Messages，否则为 OpenAI Chat Completions），以及可选的密钥。无效、已被占用或等于 `combo` 的 ID 会在字段处被拒绝；base URL 必须是可解析的 HTTP 或 HTTPS URL，localhost、IP 字面量与自定义端口仍然有效。**连接**会用所填密钥通过 `llm/discoverModels` Remote 列出端点的模型；遇到 401、404 或 405 时会换用另一种协议重试一次，并保留能列出模型的那一种。随后一次 settings 写入保存带所列模型的完整 profile，密钥存入 `<ROUTE>_API_KEY`。列出失败或没有列出任何模型时不写入任何内容。若 profile 已写入而密钥写入失败，连接只重试密钥。提供商连接成功后，对话框关闭、页面重新加载；在用户点击**测试**或**全部检查**之前，新卡片不会被检查。

**复制**会以提供商名称加“copy”、其 base URL 与协议打开对话框的**其他**步骤；对适配器未报告 base URL 的提供商（例如 DeepSeek）该项禁用。**移除**先在确认对话框中询问，并说明是否一并移除已存储的 API 密钥。确认后卡片立即隐藏并显示撤销提示；**撤销**会恢复卡片且不写入任何内容。移除只写入一次：在提示结束、另一项移除开始或页面卸载时。只有当仅用户层携带某张卡片时它才可移除，因为移除会恢复组合层的基础值。移除被拒绝时，卡片恢复显示，并在页面上说明失败原因。

### 提供商健康与站点图标

提供商健康来自 Host 的 `providerHealth` Remote，它只在 llm-health 挂载时存在；没有它时页面既不提供**测试**也不提供**全部检查**。**测试**检查一个提供商，**全部检查**检查每个活跃提供商。每次检查只在那次点击时运行：打开页面、编辑、搜索和查看图标都不会发送任何内容。结果只保存在页面内存中，重新加载即清除。卡片状态行按 llm/0004 列出的方式描述每种结果，例如“已连接 · 12 毫秒 · 3 个模型 · 密钥未验证”“密钥被拒绝（401）”，或以本地时间显示的“已限流 · 请在 10:42 后重试”。只要某个提供商最近一次检查结果为 `auth`，设置导航中的 Models 项就会显示提醒圆点。同样的健康视图会作为 `health` owner prop 传给 `settings.models.top` 与 `settings.models.footer` 席位。

提供商健康可用时，pi-ai 提供商的编辑器提供**使用站点图标**。只有这次点击会请 Host 获取提供商自身 origin 的 favicon；不超过 64 KB 的 PNG、ICO 或 SVG 会以 data URI 存入 profile 的 `icon` 字段并通过 `<img>` 渲染，任何失败都会显示原因且不存储任何内容。**移除图标**会清除该字段。

聊天失败行的代码为 `AUTH`、`MISSING_CREDENTIAL`、`RATE_LIMIT`、`QUOTA` 或 `ACCOUNT_QUOTA`，且其回合记录了提供商时，会显示**打开提供商设置**，通过 `settingsNavigation` 在 Models 页面打开该提供商的卡片。设置搜索可按名称与路由 ID 找到每个已配置的提供商。

### 首次运行弹窗

版本化声明步骤完成后，DeepSeek 步骤从同一份合并快照投影首次运行就绪状态。用户已经能够到达的**任何**提供商都会直接结束该步骤、不做渲染；只有没有任何提供商的用户才会被询问官方 DeepSeek 密钥。「稍后配置」只完成这次协调器遍历；适配器缺失、路由不活动、合并失败、只读部署或能力不可用时，该步骤不渲染即完成——Models 仍是诊断界面。

### 扩展 slot

本分区为仓库外分发的插件声明三个席位，类型定义在 [`src/client/slot-contract.ts`](src/client/slot-contract.ts) 并从 `./client` 导出。`settings.models.provider-card`（keyed）渲染在每张展示目录行的卡片内部——已保存提供商的卡片、其首次运行 setup 形态，以及添加已知提供商的第 2 步——以 `entryKey = settingsNs` 分发，owner props 携带该行的 `ConfigurableProviderView`、其已配置状态与已确认的 API 密钥凭据状态，因此在某个适配器家族 namespace 下的一次注册即可收到该家族的每张卡片，手工声明的路由也包括在内；“其他”步骤尚无目录行，保存之前不分发任何内容。`settings.models.top`（list）渲染在提供商分区上方，`settings.models.footer`（list）渲染在其下方；两者都收到 `health` owner prop，即从路由 ID 到该路由最近一次检查的圆点状态与状态行的映射。注册方通过 `ctx.slots.inject` 并以仅类型方式导入本包的 `/client` 入口来激活；没有注册方时这些席位不渲染任何内容。

Models 页面包含 **DeepSeek 账号**（`deepseek-account`，英文为 **DeepSeek Account**）。其编辑器展示共享的 DeepSeek 模型目录，不提供 API Key 或 Base URL 输入框；目录保存到账号路由自己的设置段（默认为 `llm-deepseek-account`），因此账号侧的编辑不会改写 official 路由读取的 `llm-deepseek` 段。账号可用模型目录为空时隐藏账号行，包括登录前和退登后；账号模型恢复可用时重新显示。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

页面只持有脱敏后的描述符，从不持有完整设置分区：因此每次编辑都以 `settings.mutate` 路径操作落到已存分区上——每个改动字段一次 set、每个清除字段一次 unset、删除提供商行则一次 unset。

### 校验

键入的 API 密钥按其自身字段判定：去除首尾空白后必须非空，且每个字符都必须是可打印 ASCII（`[\x21-\x7E]`），这正是 HTTP 头值能够携带的字符集——与 `@anotherharness/ah-llm` 中的 `normalizeApiKey` 互为镜像，此处复刻是因为源平面拆分禁止导入它。与粘贴的 `NAME=value` 环境行一致或包裹在匹配引号内的值，会作为同样的格式失败被拒绝。空 id、重复 id、空显式名称以及不可读、非正数或小数的容量都会在任何写入之前失败。DeepSeek 的 `models` 是一个按值整体替换的数组：编辑器先显示继承的有效行，直到第一次模型编辑把完整数组物化进用户层，重置则取消该覆盖。

### 并发与凭据

每次 settings 写入都携带卡片当前的 `revision`，因此来自另一个标签页或外部 `cordis.patch.yml` 编辑的并发写入会以 `settings/conflict` 被拒绝。settings 提交后，卡片会在存储凭据前采纳返回的脱敏用户子树与 revision，因此失败的凭据阶段只重试该阶段。删除只会在 profile 指名本页派生的 `<ROUTE>_API_KEY` 目标时移除已配置且可写的凭据，然后 unset 该 profile；两个操作都幂等。加载完成后，页面订阅转发的 `settings/document-updated`、`credentials/reference-updated` 与 `llm/adapters-updated` 属主事件，以及本地 `connection/reset`，因此外部编辑无需轮询即可收敛。

并发的 `ModelsSettingsStore.load()` 调用会在当前刷新发布 ready 或 error 快照后 resolve，包括读取已被后续刷新取代的调用。旧响应不能发布快照或完成等待中的调用；快照订阅者同步发起的刷新负责等待中的调用。预期的 Remote 失败仍作为快照诊断展示，当前读取的意外拒绝则会拒绝所有等待中的调用。

### 引导协调器

预览版说明在 `src/client/locales.ts` 中持有精确文案，并在 `src/onboarding-copy.ts` 中持有确认版本；回环时它通过既有 settings API 比较并写入 `ui-settings-general.welcomeNoticeVersion`，且只有显式点击「继续」才会记录当前版本。已确认旧版的用户会再次看到当前说明。非回环浏览器无法使用这个仅限宿主的 namespace，因此确认只保留在进程内，刷新后说明会再次出现。DeepSeek 步骤面向 `llm-deepseek` 中的 `deepseek-official`，在共享引导模态框内以仅凭据模式渲染既有 `ProviderEditor`；`credentials.set` 仍是唯一的机密写入，且不改变任何提供商设置。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

以下页面覆盖设置底座、本页所合并的 seam 与设计依据。

- [ui-settings](../ui-settings/README.zh.md)——本页所依赖 scope 与 schema 服务所在的领域底座。
- [settings](../../settings/README.zh.md)——持久化用户设置 seam 及其文件提供方。
- [credentials](../../credentials/README.zh.md)——本页写入密钥所经的凭据引用 seam。
- [llm](../../llm/README.zh.md)——本页所配置提供商所在的适配器注册表。
- [Web 配置平面](../../../.agents/notes/archived/architecture/2026-07-30-web-config-plane.md)——手写编辑器的设计依据。

-----

`settings.models.sign-in` 插槽让账号登录在凭证编辑器之前提供选择；没有贡献者时直接显示编辑器。关闭账号选择弹窗会结束整个引导步骤。从账号菜单显式重新打开时，即使已有提供者配置，也会进入同一个编辑器。

<a id="model-experience"></a>
## 模型体验

无。该包是浏览器端 UI 插件层，不注册任何面向模型的内容。

#### KV Cache 影响

无；该包既不组装也不发送提供商请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制定义编辑器的字段覆盖范围与本页的触达范围；它们是当前包约束，不是设置路线图。

- **卡片上只有 API 密钥与精选折叠字段可编辑**：手写编辑器以 schema 通用字段覆盖换取了 mockup 布局。重试策略、超时、DeepSeek 模型说明及其他进阶字段仍留在 `cordis.patch.yml` 中；编辑器未展示的现有模型字段会予以保留。
- **凭据清理范围刻意保持狭窄**：删除一行时，仅当其引用与页面派生的 `<ROUTE>_API_KEY` 目标完全一致，才会清除已配置且可写的凭据。自定义引用、环境凭据与无法识别的目标会保留，因为该行无法证明自己拥有它们。
- **只有 pi-ai 路由可以手工声明**：“其他”步骤写入 `llm-pi-ai`——唯一一个其 profile 描述整个提供商的 namespace。`llm-deepseek` 路由是组合面的事实，不是本页能创建的东西。
- **“其他”步骤采用列出的全部模型**：连接会保存端点列出的所有模型；精简列表或调整某个模型的容量需在之后的编辑中进行。
- **询问覆盖 OpenAI 兼容与 Anthropic Messages 端点**：OpenAI 协议接受标准 `data` 数组或富信息 `models` 对象，Anthropic 则使用原生模型列表路由；其余协议会报告自己无法被询问，其模型需手工填写。
- **未声明的存活路由无处渲染**：未附带可配置提供方声明即注册的路由没有 settings 地址；它在各选择器中仍然可见，但不会出现在本页的行里。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
