---
description: "squid Web 客户端设置中的连接器页：通过 GitHub CLI 连接 GitHub，让智能体在聊天中提交、推送并创建拉取请求。"
kind: "package-reference"
---

# @squidharness/squid-client-ui-settings-connectors

[English](README.md) | 中文

## 概述

打开**设置 → 连接器**（位于插件之后），连接智能体在聊天中使用的账户。该页为每个连接器列出一张卡片；GitHub 是第一个。**连接**用一次性代码将 GitHub CLI 登录，**使用令牌**用个人访问令牌登录，**断开连接**将其退出。连接后，智能体可以用该账户提交、推送、创建拉取请求并阅读议题。同一张卡片也是插件页中的 GitHub 条目。只要 Host 提供 `githubConnector` Remote 命名空间，该页就存在。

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

GitHub 卡片每次打开时都会读取状态，并显示一行状态：**已连接为 @login**、**未连接**或**未找到 GitHub CLI**；最后一种附带**安装 GitHub CLI** 链接和**重新检查**。

- **连接**向 GitHub 请求一次性代码，并以大号代码块显示，附带**复制**、**打开 github.com/login/device** 链接和等待提示。用户在 GitHub 上输入代码并授权后，卡片显示该账户。**取消**会停止登录；代码过期或被拒绝时会说明原因。
- **使用令牌**会打开一个密码输入框。**创建令牌**打开 GitHub 的令牌页面，并已选好所需的权限范围；**保存**将令牌交给 Host，由 Host 交给 GitHub CLI。页面不保留副本。
- 连接后，卡片列出智能体可以做什么，**断开连接**会在退出前请求确认。

插件页在 GitHub 条目上显示同一行状态，并在其页面中显示同一张卡片。[连接 GitHub 指南](../../../docs/user/guide/connect-github.zh.md)介绍了两种登录方式。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

Host 半部分是一个空的 `apply`，只为让本包拥有 Loader 行。浏览器半部分注入 `remote.githubConnector`，因此只在 Host 提供该命名空间时激活。它将 `ConnectorsSection` 注册到 `settings.section` 插槽，位于扩展分组的顺序 16，并带有一个 `github` 搜索行，其关键词包括 git、token 和 push；同时将 `GitHubPluginItem` 以 `github` 注册到插件页的 `plugins.item` 插槽。两者注入同一个 `GitHubConnectorController`。

控制器只在卡片挂载后读取 `githubConnector.status`，同时最多保持一个读取进行中和一个排队，并在首次加载后对转发的 `github-connector/changed` 事件和 `connection/reset` 重新读取，因此在用户打开页面之前，Host 上不会运行 `gh`。浏览器登录用自己的中止信号消费 `beginBrowserLogin` 流：取消或新的连接会中止它，从而停止 Host 上的 `gh`。粘贴的令牌直接交给 `connectWithToken`，从不进入快照。

卡片使用 `SettingsPage`、`SettingsCard`、`Button`、`Input`、`StateDot` 和 `PixelSpinner` 基础组件以及 `IconGitHubMedium` 图标；插件页绘制 `PluginArtworkGitHub` 标志。外部链接是带 `target="_blank"` 和 `rel="noreferrer"` 的普通锚点，因此只有用户点击时才会打开。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [github-connector](../../api/github-connector/README.zh.md) — 本页读取的 Host 命名空间以及内置 `github` 技能。
- [ui-settings](../ui-settings/README.zh.md) — 设置外壳及其 `settings.section` 插槽。
- [ui-plugin-manager](../ui-plugin-manager/README.zh.md) — 插件页及其 `plugins.item` 插槽。

-----

<a id="model-experience"></a>
## 模型体验

无，本包是浏览器端设置界面，不注册任何模型界面。

#### KV 缓存影响

无；本包既不组装也不发送提供方请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅 GitHub** — 该页只列出一个连接器；其他连接器会在其 Host 命名空间就绪后加入内部列表。
- **github.com 上的单一账户** — 卡片显示 CLI 的活动账户；Enterprise 主机和账户切换不在范围内（规格 client/0015）。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
