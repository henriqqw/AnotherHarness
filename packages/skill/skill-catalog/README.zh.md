---
description: "技能目录，供把 Git 仓库或文件夹添加为技能来源、审阅并安装其中技能、并在完整性校验下把已安装技能提供给智能体的用户与维护者阅读。"
kind: "package-reference"
---

# @squidharness/squid-skill-catalog

[English](README.md) | 中文

## 概述

把 Git 仓库或文件夹添加为技能来源，刷新它以列出其中的技能，并在审阅技能包含的每个文件之后安装。智能体收到的恰好是审阅过的字节：磁盘上文件被改动的技能会被扣下，直到你重新安装或移除它；被禁用的技能仍保持安装但不可见。只有对 Git 来源点击刷新才会运行 Git，任何更新都需要重新审阅。用它在机器或团队之间共享技能；自己编写的技能请放在 `~/.squid/skills`。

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

常用路径是 Web UI 的 **设置 → 技能** 区域（[`ui-settings-skills`](../../client/ui-settings-skills/README.zh.md)）：添加来源、刷新、在审阅中安装技能，然后在“已安装”标签页启用、禁用、查看或移除它。[技能指南](../../../docs/user/guide/skills.zh.md) 逐步介绍了这一流程。

### 何时选择

当技能来自他人（例如团队仓库或共享文件夹），并且应当在审阅之后才交给智能体时，使用本目录。不要用它管理你自己编写和修改的技能：已安装副本对目录而言是只读的，一旦编辑就会被标记为已修改。这类技能请放在 `~/.squid/skills`，由 [`skill-filesystem`](../skill-filesystem/README.zh.md) 发现。

### 最小配置

内置的 `web-app` 配置以 SQUID 主目录下的托管根目录挂载该行；该行需要 `ctx.skills`、`ctx.storageDomain` 和 `ctx.subprocess`，修改来源还需要 `ctx.settings`。

```yaml
- id: skill-catalog
  name: '@squidharness/squid-skill-catalog'
  config:
    root: !!js squidHomePath('skill-catalog')
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `root` | 必填 | 存放克隆、已安装副本、暂存区与空 hooks 目录的绝对托管根目录 |
| `sources` | `[]` | 用户添加的来源；`addSource` 与 `removeSource` 通过设置服务写入 |
| `allowedGitProtocols` | `['https', 'ssh']` | 来源 URL 可用的 Git 传输协议，取自 `https`、`ssh`、`http`、`git` 与 `file`；不能为空 |
| `gitTimeoutMs` | `120000` | 单条 Git 命令的截止时间 |
| `gitOutputMaxBytes` | `65536` | 为失败消息保留的 Git 输出字节数 |
| `maxSkillBytes` | `8388608` | 单个技能可包含的文件总字节数 |
| `maxFilesPerSkill` | `256` | 单个技能可包含的文件数 |
| `scanMaxDepth` | `4` | 发现过程在来源根目录下访问的目录层数 |
| `rank` | `450` | 已安装技能在全局层内的注册表排名 |

生成的[配置目录](../../../docs/config-catalog.zh.md#squidharnesssquid-skill-catalog)是所有可接受字段的完整来源。

### 来源

来源是 `{ kind: 'git', url, ref? }` 或 `{ kind: 'local', path }`，Host 根据 URL 或路径的最后一段分配 id（`team-skills`，然后是 `team-skills-2`）。Git URL 的协议必须在 `allowedGitProtocols` 中：即其 scheme，`user@host:path` 形式为 `ssh`，裸路径为 `file`。`<transport>::` 形式的 URL、以 `-` 开头的 URL，以及 `http`、`https` 或 `git` URL 中的用户名或密码都会被拒绝，因此凭据只留在你的凭据助手里。`ref` 指定分支或标签；省略时克隆跟随默认分支。文件夹路径必须是绝对路径且存在。被拒绝的请求以 `skill-catalog/invalid-source` 及其原因失败，且不保存任何内容；手动写入 profile 补丁的被拒绝条目会让该行在加载时失败，而通过实时 profile 编辑到达的被拒绝条目会被列为不可用。

### 刷新与发现

刷新是唯一会重新读取来源的操作，首次刷新之前不会列出任何内容。对 Git 来源，它把单个分支加固地浅克隆到暂存区、记录提交，并用新克隆替换之前的克隆；Git 失败、超时或不可用时保留之前的克隆、提交与列表，来源显示该错误。对文件夹，它重新扫描文件夹，不运行任何进程。Host 重启后，首次列出时会在不运行 Git 的情况下重新扫描已有克隆和已刷新过的文件夹。

技能是一个包含 `SKILL.md` 的目录，位于来源根目录下至多 `scanMaxDepth` 层；根目录本身也可以是技能。发现过程跳过 `.git`，进入 `.claude/skills` 这类隐藏目录，从不跟随链接，也不深入技能内部。当技能的 frontmatter 能被与 `skill-filesystem` 共用的解析器解析、名称有效且在来源内唯一、只包含普通文件和目录、并且不超过限制时，它就是有效的。列表显示无效技能的路径及其第一个原因：`frontmatter-missing`、`frontmatter-invalid`、`name-invalid`、`name-duplicate`、`symbolic-link`（链接、Windows junction 或 Git `120000` 条目）、`submodule`（Git `160000` 条目）、`special-file`、`too-many-files` 或 `too-large`。预览与安装会以全部原因拒绝它。

### 审阅与安装

审阅列出每个文件的大小、SHA-256、可执行位和两个标记，并返回树哈希：按代码点顺序对路径排序后，由 `[path, executable, sha256]` 三元组组成的 JSON 数组的 SHA-256。文件在可执行位被设置、以 `#!` 开头，或扩展名属于 `.sh`、`.bash`、`.zsh`、`.fish`、`.ps1`、`.psm1`、`.bat`、`.cmd`、`.exe`、`.dll`、`.so`、`.dylib`、`.py`、`.js`、`.mjs`、`.cjs`、`.ts`、`.rb`、`.pl`、`.php`、`.lua`、`.jar`、`.bin`、`.com`、`.vbs`、`.wsf`、`.msi` 或 `.command` 时被标记为**脚本**。文件的前 8000 字节含 NUL 字节或不是有效 UTF-8 时为**二进制**；二进制文件没有文本视图。

安装会重新读取技能，树哈希与审阅时不同则以 `skill-catalog/changed-since-review` 拒绝；否则把同样的字节连同审阅过的可执行位写入暂存区，将暂存区重命名为 `<root>/installed/<name>/`，最后写入账本条目。安装一个已由其他来源安装的名称会以 `skill-catalog/name-taken` 失败；从同一来源再次安装会替换副本并保留其启用状态。每个列出的技能带有状态：`absent`、`installed`、`update`（来源包含不同的文件）或 `name-taken`。

### 已安装技能

已安装技能在启用且托管副本与账本一致时由注册表提供。当技能目录的文件集合、任一大小、可执行位或 SHA-256 与账本不同，或其中含有链接或其他非普通条目时，该技能为**已修改**。检查在 Host 启动时、每次列出“已安装”时以及智能体每次加载时运行；已修改的技能会离开目录，直到其文件重新一致（例如重新安装之后），或直到你移除它。禁用只写账本，文件保留。移除会删除 `<root>/installed/<name>/` 与账本条目，不触及其他任何路径；移除来源会删除其克隆与刷新记录，而从它安装的技能仍保持安装。

“已安装”列表还会报告同名技能在何处胜过已安装技能：在全局视图中，或在某个智能体预设的视图中，例如该预设的 `skill-filesystem` 找到的 `~/.squid/skills/<name>`。目录提供方位于注册表的全局层，因此预设自己的层直接胜出；在全局层内，排名 450 让目录技能排在 `~/.squid/skills`（400）之后、`~/.agents/skills`（500）与内置技能（600）之前。

### Remote 接口

`skillCatalog` Remote 命名空间提供 `sources`、`addSource`、`removeSource`、`refresh`、`preview`、`installSkill`、`installed`、`view`、`setEnabled` 与 `removeSkill`；请求与视图结构由 [`types.ts`](src/types.ts) 定义。失败是带以下代码的 `RemoteError`：`skill-catalog/invalid-source`、`source-not-found`、`git-unavailable`、`git-failed`（退出码与保留的输出）、`git-timeout`、`bundle-not-found`、`invalid-bundle`（原因）、`changed-since-review`、`name-taken`（已安装它的来源）、`skill-not-found` 与 `path-outside-bundle`，均带 `skill-catalog/` 前缀。格式错误的来源 id 或技能名称以 `gateway/bad-request` 失败，绝对路径、含 `..` 或离开技能的路径以 `path-outside-bundle` 失败，两者都发生在任何文件访问之前。Host 事件 `skill-catalog/changed`（无负载）在来源、刷新记录或账本的每次提交变更之后以及每个新的已修改标记之后触发；API 会把它转发给客户端。

### 账本与托管根目录

账本是存储域 `skill_catalog`，版本 1，内置 JSON 后端将其保存在 `~/.squid/storages/skill_catalog.json`。表 `installed` 以技能名称为键，记录来源 id、出处（URL、ref 与提交，或文件夹路径）、树哈希、每个文件的大小、SHA-256 与可执行位、安装时读取的描述、使用提示与调用标记、安装时间以及启用标记；表 `refreshes` 以来源 id 为键，记录上次成功的刷新与上次错误。格式错误的记录会使打开该域失败。托管根目录包含 `sources/<id>/`、`installed/<name>/`、`tmp/` 与 `empty-hooks/`；Host 启动时清空 `tmp/`，并删除来源已不存在的克隆。

### Git 与网络

Git 在首次刷新时解析，而不是在加载时；在 macOS 上，`/usr/bin/git` 安装器占位程序在 `xcode-select -p` 成功之前视为不存在。每条命令都忽略标准输入，带有会终止进程树的 `gitTimeoutMs` 截止时间，以及这些参数：`-c protocol.allow=never`、为每个允许的协议设置的 `-c protocol.<p>.allow=always`、空的 `core.hooksPath`、`core.symlinks=false` 与 `core.fsmonitor=false`。环境在清理过的父环境之上加入 `GIT_TERMINAL_PROMPT=0`、`GCM_INTERACTIVE=never`、空的 `GIT_ASKPASS` 与 `SSH_ASKPASS`、`SSH_ASKPASS_REQUIRE=never`、`GIT_LFS_SKIP_SMUDGE=1` 与 `LC_ALL=C`，因此你的凭据助手和 SSH agent 仍可在不弹出提示的情况下工作。只有对 Git 来源点击刷新才会发送请求，目标是其 URL 中的主机，内容是你的 Git 配置所发送的内容（[隐私](../../../docs/privacy.zh.md)）。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

`SkillCatalogService` 是一个 Typert Remote 服务，同时从 host 行注册一个技能提供方 `catalog`。提供方的 `list` 返回已启用且未修改的账本条目，元数据取自账本，因此来源在安装之后的任何改动都不会进入目录；`get` 把托管副本的每个文件读取一次，将集合与每个哈希与账本比较，并从同一批字节中解析 `SKILL.md` 正文。每次账本变更和每个新的已修改标记都会调用注册表的 `invalidate()` 并触发 `skill-catalog/changed`。

操作通过 `KeyedLock` 按键串行：刷新、预览与来源读取使用 `source:<id>`，已安装技能的操作使用 `skill:<name>`，来源写入使用 `profile`；安装同时持有其来源键与技能键，读取会等待同一键上正在进行的变更。克隆与已安装副本通过重命名暂存目录发布；已有目标先被移到一旁，若提交步骤失败则移回。销毁时会中止正在运行的 Git 进程、拒绝排队的调用、等待正在运行的调用，并关闭账本。

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 服务、Remote 方法、提供方、完整性检查、遮蔽检查、托管根目录生命周期 |
| [`src/source.ts`](src/source.ts) | 来源、URL、ref 与路径校验；来源 id 分配 |
| [`src/bundle.ts`](src/bundle.ts) | 目录树遍历、发现、技能原因、文件标记、树哈希 |
| [`src/git.ts`](src/git.ts) | Git 解析、加固参数与环境、截止时间、流式树列表 |
| [`src/storage.ts`](src/storage.ts) | 账本域与记录校验 |
| [`src/publish.ts`](src/publish.ts) | 基于重命名的发布与恢复 |
| [`src/lock.ts`](src/lock.ts) | 按键串行 |
| [`src/types.ts`](src/types.ts) | Remote 请求、视图与错误类型 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [skill 子系统参考](../../../docs/subsystems/skills.zh.md)——目录所实现的层、排名与提供方约定。
- [skill 包](../skill/README.zh.md)——注册表与共用的 `SKILL.md` 解析器。
- [tool-skill 包](../tool-skill/README.zh.md)——已安装技能如何到达会话目录与 `skill` 工具。
- [ui-settings-skills 包](../../client/ui-settings-skills/README.zh.md)——基于此 Remote 的技能设置区域。
- [规格 skill/0001](../../../specs/skill/0001-skill-catalog-sources.md)——验收标准与设计决策。
- [Agent Note](../../../.agents/notes/implemented/feature/2026-12-14-skill-catalog-sources.zh.md)——设计理由与被否决的方案。

-----

<a id="model-experience"></a>
## 模型体验

通过 `squid-tool-skill` 间接影响模型；它把每个已启用且未修改的已安装技能在安装时记录的名称和描述渲染到会话目录中，并把其经过校验的 `SKILL.md` 正文渲染到 `skill` 工具结果中；托管路径、来源以及已禁用或已修改的技能仍被隐藏。

#### KV Cache 影响

每次账本变更和每个新的已修改标记都会使提供方失效，因此当渲染出的条目变化时，上述消费方会在现有请求历史中追加替换目录；只改变技能正文或资源的更新不会改变目录。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制是本包当前的约束，而不是任务清单。

- **资源文件只随技能一起检查**——完整性检查在列出和加载时运行；模型之后通过文件或 shell 工具读取的脚本、参考资料或资源文件没有单独的哈希检查，因此在检查与该次读取之间的编辑会到达模型。
- **Git 过滤驱动仍会运行**——hooks、子模块、链接、LFS 下载、文件系统监视器以及允许列表之外的传输都已关闭，但你在 Git 中配置的 clean 与 smudge 过滤器仍会对克隆仓库的 `.gitattributes` 所指定的路径运行。
- **仅 web-app 配置**——内置组合只在 `web-app` 中挂载该行，因此 `headless` 和其他 CLI 配置看不到已安装技能。
- **手动刷新与更新**——没有定时刷新、更新检查或自动更新，来源跟随分支、标签或默认分支，而不是固定的提交。
- **没有应用内凭据**——私有仓库只能通过你的非交互式凭据助手或 SSH agent 访问；需要提示的仓库会直接失败而不是询问。
- **项目技能不参与遮蔽检查**——遮蔽检查在没有工作区的情况下读取全局视图和每个智能体预设的常驻作用域，因此在某个工作区中胜出的同名项目技能不会被报告。
- **无效技能只列出一个原因**——“目录”列表显示第一个原因；预览与安装会报告全部原因。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
