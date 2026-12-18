---
description: "源代码管理的 Host Remote 所有者：以加固读取实时跟随会话工作区的 git 仓库，并在受信任的工作区中通过 sourceControl 命名空间执行暂存、提交、分支与远程操作。"
kind: "package-reference"
---

# @squidharness/squid-api-source-control

[English](README.md) | 中文

## 概述

为源代码管理视图提供会话工作区的 git 仓库，并执行视图提供的操作。`follow` 流式发送分支、上游计数，以及按合并、暂存与更改分组的变更路径；`refresh` 立即读取；`diff` 比较一个路径。暂存、放弃、提交、检出、储藏、抓取、拉取与推送在每个仓库的队列中运行，且只在用户信任工作区之后运行，因为它们会运行仓库自己的钩子。读取使用 [`squid-source-control`](../../workspace/source-control/README.zh.md) 的加固设置，因此不会运行仓库指定的命令，也不会访问网络。设计见 [规格 0006](../../../specs/workspace/0006-source-control-panel.md)。

## 目录

- [使用此包](#use-this-package)
- [配置](#configuration)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

将此包作为 Loader 条目挂载在 [`api-workspace-files`](../workspace-files/README.zh.md) 旁边，后者的 `workspaceFileScope` 查找会把线上的会话 id 转为工作区根目录；`web-app` bundle 两者都已挂载，[`ui-sidebar-source-control`](../../client/ui-sidebar-source-control/README.zh.md) 是对应视图。该条目注入 `subprocess` 与 `fs`。

命名空间的读取方法，均以会话为键：

- `follow()` 是 `ScmSnapshot` 值的流。第一个是当前状态；之后每一个都与前一个不同。
- `refresh()` 立即读取仓库，唤醒同一工作区的所有 follow，并返回快照。
- `diff({ path, side, origPath? })` 以审阅标签页的 `WorkspaceFileDiff` 形式返回一行的比较：`working-tree` 比较索引与工作文件，`index` 比较 `HEAD` 与索引，`merge` 比较 `HEAD` 与工作文件。绝对路径、越出仓库或指向 git 目录的路径以 `gateway/bad-request` 失败。

快照是以下之一：`repository`（根目录、head、stash 数量、分组、截断、`trusted`，以及正在进行合并、变基、拣选或还原时的 `operation`）、`not-a-repository`、带 Git 消息的 `dubious-ownership`、`git-missing`，或带读取错误的 `failed`。follow 在 `failed` 之后继续运行，并在下一次变化时恢复。

写入方法同样以会话为键，结束时唤醒所有 follow：

- `trust()` 与 `revokeTrust()` 在信任文件中记录或移除工作区。`init()` 运行 `git init`，无需信任。
- `stage(paths)`、`unstage(paths)` 与 `discard(paths)` 每次调用运行一条 git 命令，路径位于 `--` 之后。`discard` 恢复已跟踪路径并删除未跟踪路径。
- `commit({ message, amend? })` 通过标准输入发送消息。`undoLastCommit()` 即 `reset --soft HEAD~1`。
- `refs()` 列出本地分支、远程分支、标签以及远程。`checkout(input, stash)` 切换到分支、跟踪远程分支、创建分支或分离；带 `stash` 时先储藏本地更改。
- `fetch()`、`pull()`、`push({ publish? })` 与 `sync()` 是仅有的访问远程的命令。`push` 从不强制；`publish` 以 `-u` 推送。`sync` 先拉取后推送。
- `stash(includeUntracked)`、`stashPop()`、`abortOperation()` 与 `continueOperation()` 补全溢出菜单。

图形的读取（[规格 0007](../../../specs/workspace/0007-source-control-follow-ups.md)）无需信任，也不访问远程：`history(skip)` 返回分支及其上游历史的一页、哪些提交是传入与传出，以及是否还有更多；`commitChanges(hash)` 列出提交相对第一个父提交的路径；`diff` 以 `commit` 侧和提交的完整名称比较其中一个路径。缩写或符号名称以 `gateway/bad-request` 失败。

`applySelection({ path, origPath?, action, selection })` 以 `git apply` 暂存、取消暂存或放弃比较中的一个块或所选行。每个所选块都附带显示时的块；重新读取的结果不同或 Git 拒绝补丁时，调用以 `scm/patch-failed` 失败，视图会重新读取比较。取消暂存只改动索引，无需信任；暂存与放弃与其整文件形式一样需要信任。未指向任何更改的选择以 `gateway/bad-request` 失败。

合并更改的比较还有三个调用。`conflicts(path)` 列出工作文件的冲突区域，无需信任。`resolveConflict({ path, index, choice, shown })` 通过 `ctx.fs` 以“采用当前更改”“采用传入的更改”或“保留双方更改”重写一个区域，由文件版本守护；文件不再包含显示的区域时以 `scm/patch-failed` 失败。`markResolved([{ path, remove? }])` 在保留的文件仍有标记时以 `scm/markers-remain` 拒绝，然后用 `git add` 暂存保留的路径，用 `git rm` 删除其余路径。两个写入操作都需要信任。

提交框用另外两个调用起草消息。`messageModel()` 给出会话上一次请求使用的模型；在会话首次请求之前或没有模型运行时，返回 `unavailable`。`generateMessage()` 依次流式发送 `start`（模型，以及差异是否被截断）、若干 `text` 片段和 `done`，或者一个 `failed`；它像 `messageInput()` 一样读取暂存的更改，没有暂存内容时不发送任何内容，调用方中止时停止模型调用，并且从不暂存或提交。它无需信任，因为其读取不运行仓库选择的命令。

除 `init` 与信任两个方法外，所有写入在工作区受信任之前都以 `scm/untrusted` 失败。Git 失败映射为 `scm/index-locked`、`scm/nothing-to-commit`、`scm/checkout-would-overwrite`、`scm/conflict`、`scm/auth-failed`、`scm/push-rejected`、`scm/no-upstream`、`scm/timeout` 或 `scm/failed`，并附带去除了凭据的 Git 消息。

-----

<a id="configuration"></a>
## 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `timeoutMs` | `15000` | 单条 git 命令可运行的毫秒数。 |
| `outputMaxBytes` | `8388608` | 单条 git 命令的输出上限；更大的状态读作 `failed`。 |
| `maxEntries` | `5000` | 单个快照最多列出的变更路径数；其余报告为截断。 |
| `refreshDebounceMs` | `250` | follow 再次读取前合并唤醒的毫秒数。 |
| `untrackedFiles` | `all` | `all` 列出每个未跟踪文件；`normal` 只列出一次未跟踪目录。 |
| `diffMaxFileBytes` | `2097152` | 比较读取的单侧文件最大字节数；更大的一侧显示过大提示。 |
| `diffTimeoutMs` | `100` | 行比较可运行的毫秒数，超过后所有行显示为替换。 |
| `networkTimeoutMs` | `120000` | fetch、pull 或 push 可运行的毫秒数。 |
| `historyPageSize` | `50` | 图形每页列出的提交数（10–500）。 |
| `messageDiffMaxBytes` | `65536` | 生成提交消息时使用的暂存差异的最大字节数（至少 4096）；差异被截断时请求会说明。 |
| `trustFile` | 未设置 | 记录受信任工作区的 JSON 文件的绝对路径；未设置时决定只在进程生命周期内保留。`web-app` 打包设为 `~/.squid/source-control-trust.json`。 |

生成的 [配置目录](../../../docs/config-catalog.zh.md) 是可接受字段及其 JSDoc 的完整来源。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部——点击展开</summary>

`SourceControl` 是键为 `sourceControl` 的 `TypertRemoteService`。Git 通过 `subprocess` 服务解析一次（macOS 开发者工具占位程序视为缺失），每条命令都不经 shell，并受 `timeoutMs` 与 `outputMaxBytes` 约束。

follow（[`src/follow.ts`](src/follow.ts)）读取、发送快照，然后等待。四种情况会唤醒它：工作区根目录下的 `fs/observed` 写入、任意 `turn/end` 会话事件、git 目录直接条目的变化（通过 `ctx.fs.watch` 监视，因此包括 `index`、`HEAD`、`FETCH_HEAD` 等），以及 `refresh`。`refreshDebounceMs` 内的唤醒合并为一次读取；与上一个相同的快照不会发送。没有任何定时器，读取也不获取可选锁，因此从不触碰它们所监视的索引。

写入操作（[`src/index.ts`](src/index.ts)）使用仓库自己的配置运行，这正是它们需要信任的原因：钩子、过滤器与凭据助手都会像在终端中一样生效。它们保留 `GIT_TERMINAL_PROMPT=0`，因此缺少凭据时会立即失败。每个根目录有一个 `RepositoryQueue`，逐个运行它们；外部的 `index.lock` 以 `scm/index-locked` 失败并保持原样。信任文件为每个工作区保存一个不透明的键（来自工作区注册表的 `workspace:<id>`，否则为根目录的哈希），从不保存路径。

`diff` 使用库的 `readFileDiff`：仓库一侧通过 `git cat-file blob` 读取，工作一侧先经 `lstat` 再通过 `ctx.fs` 读取，因此从不跟随符号链接。每次读取都保留 `protocol.allow=never`；只有用户发起的 `fetch`、`pull`、`push` 与 `sync` 会访问远程（AC-12）。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [source-control](../../workspace/source-control/README.zh.md)——加固读取器与状态模型。
- [ui-sidebar-source-control](../../client/ui-sidebar-source-control/README.zh.md)——跟随此命名空间的视图。
- [workspace-files](../workspace-files/README.zh.md)——会话作用域查找。

-----

<a id="model-experience"></a>
## 模型体验

此命名空间不注册任何工具。用户按下“生成提交消息”时，`generateMessage` 发送一个独立的请求：固定指令（`MESSAGE_INSTRUCTION`）作为系统提示，一条用户消息包含暂存的文件与暂存的差异，差异截断到 `messageDiffMaxBytes`。请求发往会话上一次请求所用的提供方与模型。它不属于对话：不写入会话日志，也不计入用量，与会话标题相同。

#### KV Cache 影响

对对话无影响：该请求是独立的，不携带会话 id，对话自身的请求保持不变。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **生成的消息不记录**——请求不保存在会话日志中，也不出现在用量里；其费用只在提供方处可见。
- **抓取需要信任**——抓取会运行仓库的配置（凭据助手、`url.*.insteadOf`），因此与其他写入一样等待信任。
- **Host 之外的编辑较晚可见**——其他程序修改的文件在下一次唤醒时被发现：代理轮次结束、git 目录变化或 `refresh`（视图在窗口重新获得焦点时刷新）。
- **符号链接不显示行**——符号链接的工作一侧报告为二进制，而不是链接的目标文本，因此比较无法读取工作区之外的文件。
- **不监视远程跟踪引用**——在终端中 push 或 fetch 后，上游计数在下一次唤醒时更新，因为只监视 git 目录的直接条目。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
