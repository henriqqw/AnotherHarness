---
description: "GitHub 连接器的 Host Remote 所有者：将 GitHub CLI 登录或退出 github.com，让 Git 通过它认证，并在账户已连接时提供内置 github 技能。"
kind: "package-reference"
---
# GitHub Connector

[English](README.md) | 中文

## 概述

`@squidharness/squid-api-github-connector` 提供**设置 → 连接器 → GitHub** 使用的 `githubConnector` Remote 命名空间。它用浏览器设备代码或粘贴的令牌将官方 GitHub CLI（`gh`）登录到 github.com，运行 `gh auth setup-git` 让 `git` 通过 CLI 认证，也能再次退出登录。令牌保存在 CLI 自己的凭据存储中，因此智能体在聊天中通过 `git` 和 `gh` 推送、创建拉取请求时，任何令牌都不会进入它的环境。账户已连接期间，本包会提供一个内置的 `github` 技能，告诉模型如何完成这些工作。

## 目录

- [使用本包](#use-this-package)
- [配置](#configuration)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在提供 Web UI 的配置中将本包挂载为 Loader 条目，并同时挂载 [`ui-settings-connectors`](../../client/ui-settings-connectors/README.zh.md) 页面；`web-app` bundle 两者都已包含。该条目注入 `subprocess`，因此只在 Host 可以启动程序的地方运行。[连接 GitHub 指南](../../../docs/user/guide/connect-github.zh.md)介绍了用户侧的操作。

该命名空间有四个方法：

- `status()` 报告 CLI 是否已安装、其版本、已登录的账户（登录名和 Git 协议）或无账户，以及登录请求的权限范围。它只运行本地命令 `gh --version` 和 `gh config get`，因此打开页面不会联系任何服务。
- `beginBrowserLogin()` 是一个流。它启动 `gh auth login --web`，先产出一次性代码和 github.com 设备 URL，再产出带账户的 `connected`，或带原因的 `failed`：`cli-missing`、`login-failed`、`git-setup-failed` 或 `timeout`。释放该流会停止 `gh`，新的登录会停止之前的登录。
- `connectWithToken(token)` 通过标准输入将令牌交给 `gh auth login --with-token`，并返回新的状态。它会以 `github/cli-missing`、`github/login-failed` 或 `github/git-setup-failed` 失败；空令牌或过长的令牌返回 `gateway/bad-request`。
- `disconnect()` 为已登录账户运行 `gh auth logout` 并返回新的状态，或以 `github/logout-failed` 失败。

改变了账户的登录或退出会发出 `github-connector/changed`，Web UI 通过转发事件允许列表接收它。

-----

<a id="configuration"></a>
## 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `command` | `gh` | GitHub CLI 可执行文件：在 PATH 中查找的裸名称，或绝对路径。 |
| `timeoutMs` | `30000` | 单个状态、令牌登录或退出命令的期限。 |
| `loginTimeoutMs` | `900000` | 浏览器登录等待用户的最长时间；GitHub 设备代码在 15 分钟后过期。 |
| `loginScopes` | `repo`、`read:org`、`workflow` | 浏览器登录请求、粘贴的令牌需要的 OAuth 权限范围。 |
| `stateFile` | 未设置 | 记录已连接账户的绝对文件路径；该文件存在时提供 `github` 技能。`web-app` bundle 将其设为 SQUID 主目录中的 `github-connector.json`。 |

生成的[配置目录](../../../docs/config-catalog.zh.md)是可接受字段及其 JSDoc 的完整来源。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

`GitHubConnector` 是键为 `githubConnector` 的 `TypertRemoteService`。每个 `gh` 命令都经过 `subprocess` 服务：它解析可执行文件，在主目录中不经 shell 运行，并从环境中移除密钥、令牌、机密和密码变量，因此 Host 环境中的 `GH_TOKEN` 会被忽略，CLI 自己的存储是唯一的凭据。每个命令还会设置 `GH_PROMPT_DISABLED`，并关闭更新提示、加载动画、颜色和遥测。禁用提示后，`gh auth login --web` 会打印代码和设备 URL，而不是打开浏览器；只有用户点击设置中的链接时才会打开浏览器。

失败消息是 `gh` 打印的最后一行，其中提交的令牌和任何形似 GitHub 令牌的内容都会替换为 `[redacted]`，因此错误和日志都不会携带凭据。退出登录时传入 `--user`，在不支持该参数的 CLI 版本上回退为普通命令。

技能提供方通过可选的 `skills` 服务注册。只有 `stateFile` 存在时它才列出 `github` 技能；`status()`、登录和退出会创建或删除该文件并使目录失效。没有该文件的配置（包括隔离的测试主目录）永远看不到该技能。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ui-settings-connectors](../../client/ui-settings-connectors/README.zh.md) — 调用本命名空间的设置页。
- [subprocess](../../subprocess/subprocess/README.zh.md) — 每个 `gh` 命令经过的进程接缝。
- [skill](../../skill/skill/README.zh.md) — `github` 技能提供方加入的注册表。
- [连接 GitHub](../../../docs/user/guide/connect-github.zh.md) — 用户指南。

-----

<a id="model-experience"></a>
## 模型体验

通过 `squid-tool-skill` 间接影响模型；GitHub 账户已连接时，它把内置 `github` 技能的名称和描述渲染进会话目录，并将其正文渲染进 `skill` 工具结果：检查 `gh auth status`，只提交要求的路径，推送分支，用 `gh pr create` 创建拉取请求，并在 CLI 未登录时引导用户前往设置 → 连接器。

#### KV Cache 影响

连接或断开会使提供方失效，因此上述使用方会在现有请求历史后追加一份替换目录；读到相同状态的状态查询不会改变任何内容。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅 github.com** — 连接器只登录 github.com；不提供 GitHub Enterprise 主机。
- **单一账户** — 卡片显示 CLI 的活动账户；在多个已登录账户之间切换仍由 `gh auth switch` 完成。
- **请求的权限范围，而非已授予的** — `status()` 报告配置的权限范围，因为读取已授予的范围需要网络调用。
- **不安装任何东西** — 缺少 `gh` 时，页面链接到安装程序；连接器从不下载 CLI。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
