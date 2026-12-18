---
description: "squid Web 客户端右侧 Sidebar 的源代码管理 tab 类型：会话工作区的 git 分支、同步计数，以及合并、暂存与更改分组，实时跟随。"
kind: "package-reference"
---

# @squidharness/squid-client-ui-sidebar-source-control

[English](README.md) | 中文

## 概述

以 VS Code 源代码管理视图的方式查看会话工作区的 git 更改：带上游计数的分支，然后是合并更改、暂存的更改与更改，每个路径带有状态字母。视图通过 [`api-source-control`](../../api/source-control/README.zh.md) 实时跟随仓库，点击一行会在 Sidebar 标签页中打开其比较。它可以暂存、放弃、提交、切换分支并与远程同步，并在仓库可能影响的第一条命令之前请求信任工作区；设计见 [规格 0006](../../../specs/workspace/0006-source-control-panel.md)。

## 目录

- [它注册的内容](#what-it-registers)
- [视图](#the-view)
- [操作](#actions)
- [图形](#graph)
- [比较标签页](#the-comparison-tab)
- [模型体验](#model-experience)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="what-it-registers"></a>
## 它注册的内容

- **类型**——`ctx.sidebarRightTabs.register(...)`，kind 为 `source-control`，id 为 `@squidharness/squid-client-ui-sidebar-source-control`，band 为 `builtin`，无 patterns，并有一个引导条目（order 15，位于 Files 之后），其图形为分支插图。
- **命令**——`workspace.sourceControl` 在聚焦的窗格中打开或聚焦该 tab。桌面端默认 Mod+Shift+G，与 VS Code 一致；Web 端加上 Alt，因为浏览器把 Mod+Shift+G 留给查找。
- **主体与标签标题**——在该 id 下的带键 `sidebar.right.pane.tab` 与 `sidebar.right.pane.tab.title` 座位。
- **比较类型**——kind 为 `scm-diff`，id 为 `@squidharness/squid-client-ui-sidebar-source-control/diff`，band 为 `builtin`，认领 `squid-resource://scm-diff/session/<会话>/<侧>/<路径>[/<来源>]`。其标题是文件名与侧，与 VS Code 命名比较的方式一致：`a.ts (工作树)`、`a.ts (索引)`、`a.ts (合并)`、`a.ts (提交 abc1234)`；提交的比较在侧之后加上提交，`…/commit/<哈希>/<路径>[/<来源>]`。
- **提交类型**——kind 为 `scm-commit`，id 为 `@squidharness/squid-client-ui-sidebar-source-control/commit`，band 为 `builtin`，认领 `squid-resource://scm-commit/session/<会话>/<哈希>`；标题为 `提交 abc1234`。

`src/client/` 下的源文件：`definition.tsx`（两种类型）、`remote.ts`（Host 调用）、`diff-address.ts`（比较地址）、`DiffBody.tsx`（比较）、`DiffSelection.tsx` 与 `selection.ts`（其块与行操作）、`model.ts`（分组、字母、色调、文件夹树与键盘移动）、`ScmTree.tsx`（作为 ARIA 树的行）、`view-state.ts`（列表/树选择与标签计数）、`SourceControlBody.tsx`（绘制内容与它运行的操作）、`CommitBox.tsx`（提交框与主按钮）、`BranchPicker.tsx`（分支选择器）、`ScmDialogs.tsx`（确认、信任与发布对话框）、`ScmGraph.tsx` 与 `graph.ts`（图形及其通道布局）、`CommitBody.tsx`（提交标签页）、`SourceControlTitle.tsx`（标签标题）、`locales.ts`（文案）与 `index.ts`（接线）。

-----

<a id="the-view"></a>
## 视图

38px 的标题栏显示分支（或分离的提交，或未出生分支的名称）、跟踪上游时的 `↓落后 ↑领先`、存在 stash 时的 stash 数量、列表/树切换，以及刷新按钮，它也响应页面刷新快捷键。其下，合并更改仅在存在冲突时出现，暂存的更改仅在有暂存内容时出现，更改始终出现；每个分组可从标题折叠并显示数量。每行显示文件图标、按状态着色的名称、目录（列表模式）、重命名的来源，以及 VS Code 使用的字母：`M`、`A`、`D`、`R`、`C`、`T`、`U`，冲突为 `!`，其提示框写出状态全称。其无障碍名称为“文件，状态，分组”。点击一行打开其比较；悬停或键盘聚焦时出现的“打开文件”按钮打开文件本身，上下文菜单另有“打开更改”与“复制路径”。子模块没有可打开的比较。

树模式把行归到文件夹下，并像 VS Code 那样把只有一个子文件夹的链合并为一行；该选择保存在浏览器存储中，对每个源代码管理标签页生效。所有行构成一个只有单一 Tab 停靠点的 ARIA `tree`：上下键遍历可见行，左键折叠分组或文件夹或跳到其上级，右键展开，Home 与 End 跳到首尾，Enter 打开比较或切换容器，Shift+F10 或上下文菜单键打开该行的菜单。有更改时标签显示 `源代码管理 · 4`。

每个没有更改的状态都有各自的提示：无工作区、读取中、缺少 git、不是仓库、Git 的可疑所有权拒绝、读取失败与没有更改。窗口重新获得焦点时视图会重新读取。

-----

<a id="actions"></a>
## 操作

提交框位于标题栏下方。占位文字写明分支，Ctrl/Cmd+Enter 提交（提交框获得焦点时由它处理该按键），草稿按仓库在标签页与重新加载之间保留。主按钮在有更改时为“提交”，在没有上游的干净分支上为“发布分支”，在领先或落后的干净分支上为“同步更改 ↓n ↑m”，其他情况为禁用的“提交”；其菜单另有“提交（修改）”“提交并推送”与“提交并同步”。没有暂存内容时提交，会询问是否暂存全部并提交。

文件行的内联按钮可打开文件、放弃与暂存（更改）、暂存（合并更改）或取消暂存（暂存的更改）；分组或文件夹行对其中所有文件提供同样的操作。空格键暂存或取消暂存焦点行，Delete 键放弃它。放弃总会确认；路径中包含未跟踪文件时，对话框会说明有多少文件将被永久删除。分支标签会打开一个选择器，可筛选分支与标签，从当前提交或其他引用创建分支，或分离。标题栏的溢出菜单包含拉取、推送、抓取、全部提交、撤消上次提交、储藏、储藏（包括未跟踪）、弹出最新储藏、操作进行中时的中止，以及信任开关。

在未受信任的工作区中，每个运行仓库命令的操作都会先请求信任，并在用户信任后运行。一次只运行一个操作；访问远程时同步计数会旋转。失败显示在一行中，并附带其代码对应的后续操作：推送被拒绝后为拉取（从不强制），身份验证失败后为打开连接器设置，另一个 Git 进程占用索引时为重试，检出会覆盖本地更改时为储藏并切换，没有上游时为发布。正在进行的合并、变基、拣选或还原有单独一行，带“继续”与“中止”。不是仓库的文件夹提供“初始化仓库”；缺少 Git 时链接到其下载页。

-----

<a id="graph"></a>
## 图形

分组下方的**图形**部分在打开之前保持折叠，列出分支及其上游的历史记录。只有上游拥有的提交排在最前，位于**传入（n）**之下；只有分支拥有的提交带有传出标记。每一行根据父提交哈希绘制通道，然后是主题、指向该提交的引用、作者与相对日期；**加载更多**读取下一页。点击一行会打开提交标签页，列出该提交更改的路径，每个路径打开第一个父提交与该提交的比较。每次操作之后以及分支或其计数变化时，该部分都会重新读取，且从不访问远程。

-----

<a id="the-comparison-tab"></a>
## 比较标签页

标签页比较分组的两侧：更改比较索引与工作文件，暂存的更改比较 `HEAD` 与索引，合并更改比较 `HEAD` 与工作文件；重命名的旧一侧是其来源路径。它绘制 `ui-deliverables` 中审阅标签页的 [`FileDiff`](../ui-deliverables/README.zh.md)，默认并排显示，具有相同的高亮、提示以及二进制、过大与读取失败提示。标题栏包含路径、侧、内联/并排与自动换行切换，以及“打开文件”。当仓库状态变化、窗口重新获得焦点或执行页面刷新命令时，标签页会重新读取比较。

在“更改”中，每个块标题提供**暂存块**与**放弃块**，在“暂存的更改”中提供**取消暂存块**。已更改行号上方的方块用于选择该行，按住 Shift 会选择同一块中从上次按下的行到此行的所有更改；随后一个工具栏提供**暂存所选行**、**放弃所选行**或**取消暂存所选行**。放弃会先询问，仓库未受信任时暂存与放弃会请求信任，未跟踪的文件不提供操作。若自读取比较以来文件已更改，标签页会说明并重新读取。

-----

<a id="model-experience"></a>
## 模型体验

无，此包在浏览器中绘制仓库状态，不注册任何面向模型的内容。

#### KV Cache 影响

无；快照经 Remote 传输，不组装任何模型请求。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **单选**——操作作用于一行、一个文件夹或一个分组；不提供多选。
- **没有冲突操作或消息生成**——见 [规格 0007](../../../specs/workspace/0007-source-control-follow-ups.md) 的后续步骤。
- **通过控件选择行**——比较中的文本选择不会像 VS Code 编辑器那样选择行。
- **图形只显示一个分支**——它显示当前分支及其上游，而不是所有分支。
- **比较可能滞后于编辑**——编辑已修改的文件不会改变状态，因此已打开的比较会在窗口重新获得焦点或刷新时显示该编辑。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
