---
description: "squid Web 客户端右侧 Sidebar 的源代码管理 tab 类型：会话工作区的 git 分支、同步计数，以及合并、暂存与更改分组，实时跟随。"
kind: "package-reference"
---

# @squidharness/squid-client-ui-sidebar-source-control

[English](README.md) | 中文

## 概述

以 VS Code 源代码管理视图的方式查看会话工作区的 git 更改：带上游计数的分支，然后是合并更改、暂存的更改与更改，每个路径带有状态字母。视图通过 [`api-source-control`](../../api/source-control/README.zh.md) 实时跟随仓库，点击一行会在 Sidebar 标签页中打开其比较。目前它是只读的；暂存与提交属于 [规格 0006](../../../specs/workspace/0006-source-control-panel.md) 的后续阶段。

## 目录

- [它注册的内容](#what-it-registers)
- [视图](#the-view)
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
- **比较类型**——kind 为 `scm-diff`，id 为 `@squidharness/squid-client-ui-sidebar-source-control/diff`，band 为 `builtin`，认领 `squid-resource://scm-diff/session/<会话>/<侧>/<路径>[/<来源>]`。其标题是文件名与侧，与 VS Code 命名比较的方式一致：`a.ts (工作树)`、`a.ts (索引)`、`a.ts (合并)`。

`src/client/` 下的源文件：`definition.tsx`（两种类型）、`remote.ts`（follow、refresh 与 diff 调用）、`diff-address.ts`（比较地址）、`DiffBody.tsx`（比较）、`model.ts`（分组、字母、色调、文件夹树与键盘移动）、`ScmTree.tsx`（作为 ARIA 树的行）、`view-state.ts`（列表/树选择与标签计数）、`SourceControlBody.tsx`（绘制内容）、`SourceControlTitle.tsx`（标签标题）、`locales.ts`（文案）与 `index.ts`（接线）。

-----

<a id="the-view"></a>
## 视图

38px 的标题栏显示分支（或分离的提交，或未出生分支的名称）、跟踪上游时的 `↓落后 ↑领先`、存在 stash 时的 stash 数量、列表/树切换，以及刷新按钮，它也响应页面刷新快捷键。其下，合并更改仅在存在冲突时出现，暂存的更改仅在有暂存内容时出现，更改始终出现；每个分组可从标题折叠并显示数量。每行显示文件图标、按状态着色的名称、目录（列表模式）、重命名的来源，以及 VS Code 使用的字母：`M`、`A`、`D`、`R`、`C`、`T`、`U`，冲突为 `!`，其提示框写出状态全称。其无障碍名称为“文件，状态，分组”。点击一行打开其比较；悬停或键盘聚焦时出现的“打开文件”按钮打开文件本身，上下文菜单另有“打开更改”与“复制路径”。子模块没有可打开的比较。

树模式把行归到文件夹下，并像 VS Code 那样把只有一个子文件夹的链合并为一行；该选择保存在浏览器存储中，对每个源代码管理标签页生效。所有行构成一个只有单一 Tab 停靠点的 ARIA `tree`：上下键遍历可见行，左键折叠分组或文件夹或跳到其上级，右键展开，Home 与 End 跳到首尾，Enter 打开比较或切换容器，Shift+F10 或上下文菜单键打开该行的菜单。有更改时标签显示 `源代码管理 · 4`。

每个没有更改的状态都有各自的提示：无工作区、读取中、缺少 git、不是仓库、Git 的可疑所有权拒绝、读取失败与没有更改。窗口重新获得焦点时视图会重新读取。

-----

<a id="the-comparison-tab"></a>
## 比较标签页

标签页比较分组的两侧：更改比较索引与工作文件，暂存的更改比较 `HEAD` 与索引，合并更改比较 `HEAD` 与工作文件；重命名的旧一侧是其来源路径。它绘制 `ui-deliverables` 中审阅标签页的 [`FileDiff`](../ui-deliverables/README.zh.md)，默认并排显示，具有相同的高亮、提示以及二进制、过大与读取失败提示。标题栏包含路径、侧、内联/并排与自动换行切换，以及“打开文件”。当仓库状态变化、窗口重新获得焦点或执行页面刷新命令时，标签页会重新读取比较。

-----

<a id="model-experience"></a>
## 模型体验

无，此包在浏览器中绘制仓库状态，不注册任何面向模型的内容。

#### KV Cache 影响

无；快照经 Remote 传输，不组装任何模型请求。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **只读**——尚无暂存、取消暂存、放弃或提交；它们将随规格 0006 第 3 阶段的信任提示一起提供。
- **比较可能滞后于编辑**——编辑已修改的文件不会改变状态，因此已打开的比较会在窗口重新获得焦点或刷新时显示该编辑。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
