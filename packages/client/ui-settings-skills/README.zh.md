---
description: "squid Web 客户端设置中的“技能”区域：带启用开关的已安装技能、完整性与遮蔽警告、用户添加的技能来源，以及每次安装前逐个文件的审阅。"
kind: "package-reference"
---

# @squidharness/squid-client-ui-settings-skills

[English](README.md) | 中文

## 概述

打开 **设置 → 技能** 管理从来源安装的技能：逐个启用或禁用、查看其文件或移除，并在技能被磁盘上的修改改变或被其他技能覆盖时看到提示。“目录”标签页把 Git 仓库或文件夹添加为来源、刷新它，并在列出每个文件大小与哈希的审阅之后安装技能。搜索可缩小任一标签页的范围。该区域在 Host 提供技能目录时存在。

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

**技能** 入口位于设置中的“智能体预设”之后，默认打开 **已安装** 标签页；[技能指南](../../../docs/user/guide/skills.zh.md) 逐步介绍首次安装。每个操作都调用 [`skill-catalog`](../../skill/skill-catalog/README.zh.md) Remote，该区域在每次操作之后以及收到 Host 的 `skill-catalog/changed` 事件时重新读取列表，控件在其操作运行期间保持禁用。

### 已安装标签页

每一行显示技能的名称和描述、来源位置以及提交与安装时间，并带有 **启用** 开关。**来源已移除** 标签标出来源已被移除的技能；该技能仍保持安装。**磁盘上的文件已被修改** 提示列出被修改的路径，并说明在重新安装或移除之前该技能不会提供给智能体。遮蔽行列出胜过该技能的同名技能所在的来源与视图，其中 **所有智能体** 代表全局视图，其他视图为智能体预设 id。**查看** 打开技能的文件。行的 ⋯ 菜单中的 **移除** 会先要求确认，然后用 **撤销** 提示隐藏该技能；提示结束、离开页面或关闭设置时才删除已安装副本，**撤销** 不会删除任何内容。

### 目录标签页

**添加来源** 表单接受 Git 仓库 URL 及可选的分支或标签，或绝对文件夹路径；被拒绝的来源会在表单下方显示原因，例如 URL 中含有用户名或密码。每张来源卡片显示其位置、**尚未刷新** 或上次刷新时间与提交、**刷新** 以及 ⋯ 菜单中的 **移除来源**；移除来源会要求确认，保留从它安装的技能，并在删除来源之前同样提供 **撤销** 提示。刷新失败时卡片显示 Git 的错误，之前的列表保留。每个列出的技能显示其文件数和大小以及一个操作：**安装**、来源包含不同文件时的 **更新**、**已安装** 标签，或在另一来源已安装同名技能时的 **名称已被使用** 标签。无法安装的技能会连同其路径和原因一起列出。

### 审阅与文件查看

**安装** 和 **更新** 会打开以技能名称为标题、注明其来源与提交的审阅；在审阅中点击 **安装** 之前不会安装任何内容。审阅列出每个文件的大小、SHA-256 以及 **脚本** 或 **二进制** 标签，选中的文件以源文本显示、从不渲染，因此审阅展示的正是智能体将收到的字节；二进制文件改为显示一条说明。如果技能在审阅打开后发生变化，Host 会拒绝安装，审阅会带着当前文件和一条警告重新打开。已安装技能上的 **查看** 为已安装副本显示同样的文件列表和源文本。

### 搜索

搜索框使用 `rankByName` 按每个技能的名称和描述过滤当前标签页：前缀匹配在前，其后是更接近的匹配。在“目录”标签页中，输入查询时会隐藏没有匹配技能的来源。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

浏览器侧注入 `remote.skillCatalog`，因此该区域只在 Host 提供该命名空间时注册；它以顺序 25 注册 `settings.section` id `skills`，并使用 `settings.skills` 语言命名空间（en、zh）。`SkillsController` 持有一个快照 store，包含加载状态、来源、已安装技能、进行中的操作键、上次拒绝、打开的审阅和打开的查看器；插槽的 `inject` 把 store 和控制器的操作交给 `SkillsSection`。加载会合并，只有在该区域首次加载之后，`skill-catalog/changed` 和 `connection/reset` 才会请求重新加载。审阅与查看器的回复带有请求计数，因此针对已关闭或已替换对话框的回复会被丢弃。

| 文件 | 作用 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 插槽注册、语言注册、事件订阅 |
| [`src/client/skills-store.ts`](src/client/skills-store.ts) | 控制器、加载、操作、审阅与查看器状态 |
| [`src/client/SkillsSection.tsx`](src/client/SkillsSection.tsx) | 页面、标签页、搜索、提示、延迟移除及其撤销提示 |
| [`src/client/InstalledTab.tsx`](src/client/InstalledTab.tsx) | 已安装行 |
| [`src/client/CatalogTab.tsx`](src/client/CatalogTab.tsx) | 添加来源表单、来源卡片、列出的技能 |
| [`src/client/dialogs.tsx`](src/client/dialogs.tsx) | 审阅与查看器对话框 |
| [`src/client/text.ts`](src/client/text.ts) | 拒绝与错误文案、位置、大小、时间 |
| [`src/client/locales.ts`](src/client/locales.ts) | 英文与中文文案 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [skill-catalog 包](../../skill/skill-catalog/README.zh.md)——来源、审阅、安装、完整性，以及本区域调用的 Remote。
- [ui-settings 包](../ui-settings/README.zh.md)——设置外壳及其 `settings.section` 插槽。
- [ui-primitives 包](../ui-primitives/README.zh.md)——本区域使用的对话框、标签页、开关与 `rankByName`。
- [ui-skill 包](../ui-skill/README.zh.md)——编辑器的 `/` 列表，它会跟随技能的启用与禁用。
- [技能指南](../../../docs/user/guide/skills.zh.md)——面向用户的逐步说明。

-----

<a id="model-experience"></a>
## 模型体验

无，本包是浏览器侧的设置界面；它安装的技能通过 `squid-skill-catalog` 到达智能体。

#### KV 缓存影响

无；本包既不组装也不发送提供方请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **只显示源文本**——审阅和查看器从不渲染 Markdown 或图片；二进制文件只显示大小和哈希，没有预览。
- **整文件查看**——选中文件会把其完整文本（最多为目录的 `maxSkillBytes`）加载到一个块中，不分页。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
