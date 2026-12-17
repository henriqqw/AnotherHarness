---
description: "squid Web 客户端右侧 Sidebar 的源代码管理 tab 类型：会话工作区的 git 分支、同步计数，以及合并、暂存与更改分组，实时跟随。"
kind: "package-reference"
---

# @squidharness/squid-client-ui-sidebar-source-control

[English](README.md) | 中文

## 概述

以 VS Code 源代码管理视图的方式查看会话工作区的 git 更改：带上游计数的分支，然后是合并更改、暂存的更改与更改，每个路径带有状态字母。视图通过 [`api-source-control`](../../api/source-control/README.zh.md) 实时跟随仓库，并在 Sidebar 中打开已更改的文件。目前它是只读的；暂存、提交与差异属于 [规格 0006](../../../specs/workspace/0006-source-control-panel.md) 的后续阶段。

## 目录

- [它注册的内容](#what-it-registers)
- [视图](#the-view)
- [模型体验](#model-experience)
- [已知限制与暂缓事项](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="what-it-registers"></a>
## 它注册的内容

- **类型**——`ctx.sidebarRightTabs.register(...)`，kind 为 `source-control`，id 为 `@squidharness/squid-client-ui-sidebar-source-control`，band 为 `builtin`，无 patterns，并有一个引导条目（order 15，位于 Files 之后），其图形为分支插图。
- **命令**——`workspace.sourceControl` 在聚焦的窗格中打开或聚焦该 tab。桌面端默认 Mod+Shift+G，与 VS Code 一致；Web 端加上 Alt，因为浏览器把 Mod+Shift+G 留给查找。
- **主体与标签标题**——在该 id 下的带键 `sidebar.right.pane.tab` 与 `sidebar.right.pane.tab.title` 座位。

`src/client/` 下的源文件：`definition.tsx`（类型）、`remote.ts`（follow 与 refresh 调用）、`model.ts`（分组、字母与色调）、`SourceControlBody.tsx`（绘制内容）、`SourceControlTitle.tsx`（标签标题）、`locales.ts`（文案）与 `index.ts`（接线）。

-----

<a id="the-view"></a>
## 视图

38px 的标题栏显示分支（或分离的提交，或未出生分支的名称）、跟踪上游时的 `↓落后 ↑领先`、存在 stash 时的 stash 数量，以及刷新按钮，它也响应页面刷新快捷键。其下，合并更改仅在存在冲突时出现，暂存的更改仅在有暂存内容时出现，更改始终出现；每个分组可从标题折叠并显示数量。每行显示文件图标、按状态着色的名称、目录，以及 VS Code 使用的字母：`M`、`A`、`D`、`R`、`C`、`T`、`U`，冲突为 `!`。其无障碍名称为“文件，状态，分组”。点击一行即打开该文件；已删除的文件无可打开。

每个没有更改的状态都有各自的提示：无工作区、读取中、缺少 git、不是仓库、Git 的可疑所有权拒绝、读取失败与没有更改。窗口重新获得焦点时视图会重新读取。

-----

<a id="model-experience"></a>
## 模型体验

无，此包在浏览器中绘制仓库状态，不注册任何面向模型的内容。

#### KV Cache 影响

无；快照经 Remote 传输，不组装任何模型请求。

## 已知限制与暂缓事项

<a id="known-limitations-and-deferred-work"></a>

- **只读**——尚无暂存、取消暂存、放弃或提交；它们将随规格 0006 第 3 阶段的信任提示一起提供。
- **无差异视图**——点击行打开文件，而不是与 `HEAD` 或索引的比较。
- **仅列表**——树形呈现及其切换尚未绘制。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
