---
description: "源代码管理读取的 Host Remote 所有者：读取会话工作区的 git 仓库且不运行仓库指定的命令，并通过 sourceControl 命名空间实时跟随。"
kind: "package-reference"
---

# @squidharness/squid-api-source-control

[English](README.md) | 中文

## 概述

为源代码管理视图提供会话工作区的 git 仓库。`follow` 流式发送分支、上游计数、stash 数量，以及按合并、暂存与更改分组的变更路径，并在仓库变化时发送新快照；`refresh` 立即读取；`diff` 比较一个已更改的路径。读取使用 [`squid-source-control`](../../workspace/source-control/README.zh.md) 的加固设置，因此不会运行仓库指定的命令，也不会访问网络。设计见 [规格 0006](../../../specs/workspace/0006-source-control-panel.md)。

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

命名空间有三个方法，均以会话为键：

- `follow()` 是 `ScmSnapshot` 值的流。第一个是当前状态；之后每一个都与前一个不同。
- `refresh()` 立即读取仓库，唤醒同一工作区的所有 follow，并返回快照。
- `diff({ path, side, origPath? })` 以审阅标签页的 `WorkspaceFileDiff` 形式返回一行的比较：`working-tree` 比较索引与工作文件，`index` 比较 `HEAD` 与索引，`merge` 比较 `HEAD` 与工作文件。绝对路径、越出仓库或指向 git 目录的路径以 `gateway/bad-request` 失败。

快照是以下之一：`repository`（根目录、head、stash 数量、分组、截断）、`not-a-repository`、带 Git 消息的 `dubious-ownership`、`git-missing`，或带读取错误的 `failed`。follow 在 `failed` 之后继续运行，并在下一次变化时恢复。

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

生成的 [配置目录](../../../docs/config-catalog.zh.md) 是可接受字段及其 JSDoc 的完整来源。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部——点击展开</summary>

`SourceControl` 是键为 `sourceControl` 的 `TypertRemoteService`。Git 通过 `subprocess` 服务解析一次（macOS 开发者工具占位程序视为缺失），每条命令都不经 shell，并受 `timeoutMs` 与 `outputMaxBytes` 约束。

follow（[`src/follow.ts`](src/follow.ts)）读取、发送快照，然后等待。四种情况会唤醒它：工作区根目录下的 `fs/observed` 写入、任意 `turn/end` 会话事件、git 目录直接条目的变化（通过 `ctx.fs.watch` 监视，因此包括 `index`、`HEAD`、`FETCH_HEAD` 等），以及 `refresh`。`refreshDebounceMs` 内的唤醒合并为一次读取；与上一个相同的快照不会发送。没有任何定时器，读取也不获取可选锁，因此从不触碰它们所监视的索引。

`diff` 使用库的 `readFileDiff`：仓库一侧通过 `git cat-file blob` 读取，工作一侧先经 `lstat` 再通过 `ctx.fs` 读取，因此从不跟随符号链接。每条命令都保留 `protocol.allow=never`，且没有一条是传输命令（AC-12）。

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

无，此命名空间向浏览器提供仓库状态，不注册任何面向模型的内容。

#### KV Cache 影响

无；快照经 Remote 传输，不组装任何模型请求。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **仅读取**——暂存、提交、分支与远程属于规格 0006 的后续阶段。
- **Host 之外的编辑较晚可见**——其他程序修改的文件在下一次唤醒时被发现：代理轮次结束、git 目录变化或 `refresh`（视图在窗口重新获得焦点时刷新）。
- **符号链接不显示行**——符号链接的工作一侧报告为二进制，而不是链接的目标文本，因此比较无法读取工作区之外的文件。
- **不监视远程跟踪引用**——在终端中 push 或 fetch 后，上游计数在下一次唤醒时更新，因为只监视 git 目录的直接条目。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
