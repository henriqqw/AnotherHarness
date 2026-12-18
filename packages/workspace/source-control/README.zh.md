---
description: "为源代码管理视图提供加固的 git 状态读取：不运行仓库自己指定的任何命令，解析 porcelain v2，并按 VS Code 的方式分组变更。"
kind: "package-library"
---

# @squidharness/squid-source-control

[English](README.md) | 中文

## 概述

为源代码管理视图读取仓库的 git 状态，且不运行仓库自行指定的任何命令。普通的 `git status` 会运行仓库的 `core.fsmonitor` 命令、其配置的 clean 过滤器以及 `post-index-change` 钩子；本包逐一关闭它们。它把 `git status --porcelain=v2` 解析为当前位置（分支、上游、领先与落后计数）、stash 数量，以及按 VS Code 方式分组的变更：合并变更、暂存的变更与变更。它还构建受信任工作区所运行的写入命令。Files 标签页经由 `@squidharness/squid-workspace-changes` 使用它读取，源代码管理视图经由 `@squidharness/squid-api-source-control` 使用它；设计见 [规格 0006](../../../specs/workspace/0006-source-control-panel.md)。

## 目录

- [加固读取](#hardened-reads)
- [状态模型](#status-model)
- [比较](#comparisons)
- [操作](#operations)
- [历史记录](#history)
- [块与行操作](#block-and-line-actions)
- [冲突标记](#conflict-markers)
- [消息输入](#message-input)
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

<a id="comparisons"></a>
## 比较

`readFileDiff(git, cwd, request, readWorking, options, signal)` 按其分组的定义比较一个已更改的路径：更改比较索引与工作文件，暂存的更改比较 `HEAD` 与索引，合并更改比较 `HEAD` 与工作文件；重命名从 `origPath` 读取旧的一侧。仓库一侧来自 `git cat-file blob`，它不应用任何过滤器、textconv 或外部差异驱动，并先由 `git cat-file -s` 检查大小；工作一侧由调用方读取。绝对路径、用 `..` 越出、指向 git 目录或（在 Windows 上）含冒号的路径会在运行任何命令前抛出 `UnsafeRepositoryPathError`。任一侧超过 `maxFileBytes` 时比较为 `oversized`，含 NUL 字节时为 `binary`。`compareText` 生成带三行上下文的 hunk，超过 `diffTimeoutMs` 时退化为整文件替换；`@squidharness/squid-workspace-changes` 的轮次比较使用同一函数。

-----

<a id="operations"></a>
## 操作

写入一侧是一组参数构建函数与辅助函数，由 Host 服务在用户信任工作区之后，以仓库自己的配置运行：

- `stageArgs`、`unstageArgs`（未诞生的 head 上使用 `rm --cached`）、`discardPlan`（已跟踪路径用 `restore --worktree`，未跟踪路径用 `clean -f -d`）与 `commitCommand`（`commit -F -`，消息通过标准输入）把每个路径放在 `--` 之后；`checkedPaths` 拒绝 `isRepositoryPath` 不接受的路径。
- `checkoutArgs` 为本地分支构建 `switch`，为远程分支构建 `switch --track`，创建时用 `switch -c`，分离时用 `switch --detach`；`isBranchName` 与 `isRefName` 先检查名称。`pushArgs` 从不强制，发布时加 `-u`。`parseRefs` 读取 `REFS_QUERY` 的 `for-each-ref` 输出。
- `RepositoryQueue` 让每个仓库一次按顺序运行一个操作。`runOperation` 以 `GIT_WRITE_ENV`（无提示、C 区域设置）运行 git，并抛出 `ScmOperationError`，其 `ScmFailureCode` 由 `classifyFailure` 从 Git 输出推断，输出先经 `redactCredentials` 与 `failureText` 清理。
- `TrustStore` 在 JSON 文件中以不透明的键记录受信任的工作区。`readInProgress` 根据 git 目录判断正在进行的合并、变基、拣选或还原。

-----

<a id="history"></a>
## 历史记录

源代码管理图形（[规格 0007](../../../specs/workspace/0007-source-control-follow-ups.md)）通过四个纯辅助函数读取，全部是读取加固下的本地读取。`historyArgs` 对 `HEAD` 以及存在时的 `@{upstream}` 构建 `git log --topo-order -z`，并带上 `--no-show-signature`，使 `log.showSignature` 无法启动签名程序；`parseHistory` 返回 `ScmCommit` 值（哈希、父提交、作者、日期、主题、引用）。`AHEAD_BEHIND_ARGS` 与 `parseAheadBehind` 区分传出与传入提交。`commitFilesArgs` 与 `parseCommitFiles` 列出提交相对第一个父提交更改的路径。`readFileDiff` 接受 `commit` 侧，比较 `<hash>^1:<path>` 与 `<hash>:<path>`；每个辅助函数只接受完整对象名（`isCommitHash`）。

-----

<a id="block-and-line-actions"></a>
## 块与行操作

`selectionCommand(git, repository, request, readWorking, options, signal)` 将比较中的块或行操作（[规格 0007](../../../specs/workspace/0007-source-control-follow-ups.md)）转换为一次 `git apply`，补丁通过标准输入传入。它用 `readDiffSides`（`readFileDiff` 背后的读取器）重新读取两侧，用 `pickedLines` 检查每个所选块仍是显示时的块（否则为 `scm/patch-failed`），并用 `applyPickedLines` 计算目标应有的文本：暂存把所选更改应用到索引的文本，取消暂存与放弃则在索引或工作文件的文本中撤消它们。未选中的删除行保留，未选中的新增行省略；缺少的末尾换行和回车符都会保留。`textPatch` 从目标的当前文本写出补丁，因此目标变化时 Git 会拒绝它；暂存与取消暂存加上 `--cached`。未选择任何更改、选择了上下文行、未跟踪文件或“更改”中的重命名的请求会抛出 `InvalidSelectionError`。

-----

<a id="conflict-markers"></a>
## 冲突标记

`parseConflicts(text)` 列出 Git 写入工作文件的冲突区域（[规格 0007](../../../specs/workspace/0007-source-control-follow-ups.md)）：`<<<<<<< current`、可选的 diff3 `||||||| base`、`=======` 与 `>>>>>>> incoming`，标记字符恰好七个。未闭合的区域会被忽略，在已打开的区域中再次出现开始标记时会重新开始该区域。`resolveConflict(text, index, choice)` 保留当前一侧、传入一侧或双方（当前在前），删除标记与基础部分，其余字节（包括回车符）保持不变；索引不指向任何区域时抛出 `ConflictChangedError`。`sameConflict` 将区域与标签页显示的区域比较，`markResolvedPlan` 为保留的路径构建一次 `git add`，为删除的路径构建一次 `git rm`。

-----

<a id="message-input"></a>
## 消息输入

生成的提交消息以暂存的更改为依据（[规格 0007](../../../specs/workspace/0007-source-control-follow-ups.md)）。`STAGED_SUMMARY_ARGS` 与 `STAGED_DIFF_ARGS` 以 `--no-ext-diff` 与 `--no-textconv` 从索引读取它们，因此仓库选择的差异程序永远不会运行。`messageInput(nameStatus, diff, maxBytes)` 为每个暂存路径给出一行 `<字母> <路径>`，并把差异截断到 `maxBytes` 以内最后一个完整行，绝不在字符中间截断。`messagePrompt` 将两者合并并说明差异是否被截断；`MESSAGE_INSTRUCTION` 是请求携带的固定指令。

-----

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **“更改”中的重命名没有按行暂存**——意图添加的重命名以整个文件暂存；二进制、过大与未跟踪的文件没有行操作。
- **轮次记录器尚未加固**——`@squidharness/squid-workspace-changes` 仍通过向私有索引执行 `git add` 记录轮次快照，这会运行仓库的过滤器与监视器；将其迁移到这些设置是后续工作。
- **每次读取一个仓库**——不读取嵌套仓库与子模块内容；子模块以一条带 `submodule` 标记的条目出现。
- **存储内容对比磁盘内容**——比较按存储形式读取仓库一侧，按磁盘内容读取工作一侧，且不运行过滤器。启用换行符转换或 Git LFS 时，文件可能显示 `git diff` 会隐藏的差异，在这类文件中放弃所选行会以 `scm/patch-failed` 失败，因为 `git apply` 会先转换工作文件再匹配。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
