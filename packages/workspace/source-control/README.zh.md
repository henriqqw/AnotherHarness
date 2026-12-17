---
description: "为源代码管理视图提供加固的 git 状态读取：不运行仓库自己指定的任何命令，解析 porcelain v2，并按 VS Code 的方式分组变更。"
kind: "package-library"
---

# @squidharness/squid-source-control

[English](README.md) | 中文

## 概述

为源代码管理视图读取仓库的 git 状态，且不运行仓库自行指定的任何命令。普通的 `git status` 会运行仓库的 `core.fsmonitor` 命令、其配置的 clean 过滤器以及 `post-index-change` 钩子；本包逐一关闭它们。它把 `git status --porcelain=v2` 解析为当前位置（分支、上游、领先与落后计数）、stash 数量，以及按 VS Code 方式分组的变更：合并变更、暂存的变更与变更。Files 标签页经由 `@squidharness/squid-workspace-changes` 使用它读取，源代码管理视图经由 `@squidharness/squid-api-source-control` 使用它；设计见 [规格 0006](../../../specs/workspace/0006-source-control-panel.md)。

## 目录

- [加固读取](#hardened-reads)
- [状态模型](#status-model)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="hardened-reads"></a>
## 加固读取

`readStatusRecords(git, cwd, options, signal)` 与 `readRepositoryStatus(git, cwd, options, signal)` 接受任何不经 shell 执行 git 可执行文件的运行器。每条命令都使用 `GIT_READ_ENV` 运行：不弹出终端或凭据提示、不下载 LFS 内容、不获取可选锁（因此从不写入索引，也不会触发 `post-index-change`）、清空命令行配置，并使用 C 区域设置。一次读取运行三条命令：

1. `git rev-parse --show-toplevel --absolute-git-dir` 定位仓库及其 git 目录，链接工作树会把 git 目录放在别处。Git 的“not a git repository”与“dubious ownership”拒绝以 `ScmUnavailable` 值返回；其他失败会抛出。
2. `git config --show-scope -z --get-regexp ^filter\.` 列出每个过滤驱动及定义它的作用域。`repositoryFilterDrivers` 保留在 local 或 worktree 配置中定义的驱动，包括这些配置所包含的文件。来自 system 与 global 配置的驱动（例如 Git LFS）属于用户，保持启用。名称含 `=` 的驱动无法用 `git -c` 覆盖，因此读取以 `UnsafeRepositoryConfigError` 拒绝。
3. `git status --porcelain=v2 -z --branch --show-stash` 以 `readHardeningArgs` 运行：`core.fsmonitor=false`、`protocol.allow=never`，并为每个仓库驱动设置空的 `clean`、`smudge` 与 `process` 命令以及 `required=false`。

状态输出超过运行器输出上限时抛出 `StatusOutputTooLargeError`，因为上限只保留尾部，分支头信息会丢失。

`SubprocessGitRunner` 通过 `subprocess` 服务不经 shell 运行 git，并受超时与输出上限约束；`resolveGitExecutable` 只查找一次 git，并把 macOS 开发者工具占位程序视为缺失。

-----

<a id="status-model"></a>
## 状态模型

`parseStatusV2(stdout, limit)` 遵循 `git-status` 手册中的格式。它读取 `# branch.*` 与 `# stash` 头信息，并忽略未知的头信息。它读取普通（`1`）、重命名或复制（`2`，其源路径是下一个以 NUL 结尾的字段）、未合并（`u`）与未跟踪（`?`）记录，保留前 `limit` 条，超出时报告 `truncated`。被忽略（`!`）的记录会跳过，其他记录类型会抛出。

`groupRecords(records)` 生成 `ScmGroups`。未合并路径连同两字母冲突代码（`DD`、`AU`、`UD`、`UA`、`DU`、`AA`、`UU`）进入 `merge`。暂存字母进入 `index`。未暂存字母与未跟踪路径进入 `workingTree`，因此已暂存后又被编辑的路径会同时出现在两组中。路径保持相对于仓库根目录。可在浏览器使用的类型位于 [`src/types.ts`](src/types.ts)，并从 `./types` 导出。

-----

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **仅读取**——本包不暂存、不提交、不切换分支，也不访问远程；这些操作属于规格 0006 的后续阶段。
- **轮次记录器尚未加固**——`@squidharness/squid-workspace-changes` 仍通过向私有索引执行 `git add` 记录轮次快照，这会运行仓库的过滤器与监视器；将其迁移到这些设置是后续工作。
- **每次读取一个仓库**——不读取嵌套仓库与子模块内容；子模块以一条带 `submodule` 标记的条目出现。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
