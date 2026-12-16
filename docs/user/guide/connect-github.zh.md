# 连接 GitHub

[English](connect-github.md) | 中文

设置 → **连接器** → **GitHub** 会将 GitHub CLI（`gh`）登录到你的 GitHub 账户。连接后，你可以在聊天中让智能体提交、推送分支、创建拉取请求或阅读议题，它会使用该账户。令牌保存在 GitHub CLI 自己的凭据存储中；SQUID 不保留副本，也从不向模型展示它。

## 开始之前

在运行 SQUID 的机器上安装 [GitHub CLI](https://cli.github.com)。如果未安装，卡片会显示**未找到 GitHub CLI** 并链接到安装程序；安装后选择**重新检查**。

如果你已在终端中登录过 `gh`，卡片会显示**已连接为 @your-login**，无需其他操作。

## 用代码连接

1. 打开**设置 → 连接器**，在 GitHub 卡片上选择**连接**。
2. 卡片显示一个一次性代码，例如 `ABCD-1234`。选择**复制**，然后选择**打开 github.com/login/device**。
3. 在 GitHub 上粘贴代码并授权 **GitHub CLI**。
4. 回到 SQUID，卡片显示**已连接为 @your-login**。

代码在 15 分钟后过期；过期后请再次选择**连接**。**取消**会停止你不再需要的登录。

## 用令牌连接

1. 选择**使用令牌**，然后选择**创建令牌**。GitHub 会打开其令牌页面，并已选好 `repo`、`read:org` 和 `workflow` 权限范围。
2. 创建令牌并复制。
3. 将其粘贴到输入框中并选择**保存**。

如果 GitHub 拒绝该令牌，卡片会显示 GitHub 的消息；请检查令牌是否已过期，以及是否具有所列的权限范围。

## 在聊天中使用 GitHub

直接说出你想要的结果，例如：

> 用一条简短的消息提交 `src/` 中的更改，推送到一个新分支，并创建拉取请求。

智能体通过其 shell 工具在工作区中运行 `git` 和 `gh`，因此通常的审批规则同样适用。它会报告 GitHub 返回的拉取请求或议题 URL。如果 GitHub CLI 未登录，智能体会请你在这里连接，而不是在聊天中索要令牌。

## 断开连接

在卡片上选择**断开连接**并确认。这会在本机上将 GitHub CLI 退出登录，对 SQUID 和任何使用 `gh` 的终端都生效。你也可以在 GitHub 的 **Settings → Applications** 中撤销授权。

## 隐私

打开连接器页面只读取 CLI 的本地配置，不会联系 GitHub。只有在你连接、断开连接，以及智能体运行需要 GitHub 的 `git` 或 `gh` 命令时，才会联系 GitHub。

## 配置

Host 条目 `@squidharness/squid-api-github-connector` 接受 GitHub CLI 可执行文件（`command`）、命令期限（`timeoutMs`）、代码登录的等待时长（`loginTimeoutMs`）和请求的权限范围（`loginScopes`）。[包 README](../../../packages/api/github-connector/README.zh.md#configuration) 列出了默认值。
