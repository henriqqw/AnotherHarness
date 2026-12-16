---
description: "目录选择 seam 的应用内浏览后端：为 web GUI 宿主提供单层目录列举与子目录创建，也能服务于远程客户端。"
kind: "package-reference"
---

# @squidharness/squid-host-directory-picker-browse

[English](README.md) | 中文

## 概述

无法触达 OS 选择器的用户仍能通过 `squid-host-directory-picker-browse` 选择工作区目录：它基于 Node 标准库提供单层目录列举与子目录创建，宿主屏幕上不渲染任何东西——因此它能服务原生后端无法触及的远程客户端。列举只返回目录、按名称排序，跟随指向目录的符号链接，并携带宿主判定的 `hidden` 标志；创建不递归，且把名称校验为单个路径段。一行组合配置还会用应用内**选择工作区目录**对话框填满工作区流程的目录扩展位。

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

在远程浏览器、SSH 转发会话或无人值守宿主等无法使用 OS 选择器的场景中，如果必须选择工作区目录，请组合此后端。工作区流程驱动 `directoryPicker/list`、`directoryPicker/places` 与 `directoryPicker/createDirectory`；三者都基于宿主文件系统返回结果。

### 列举目录

`list(path?)` 返回一个目录层级：按名称排序的子目录及其绝对路径、`hidden` 标志（POSIX 上为点前缀）、`home` 锚点，以及 `crumbs`——从根到目标的祖先链，其中每个 crumb 都是跳转目标，根以完整路径标注。不带路径时列举宿主账户的家目录。单次调用至多返回 `maxEntries` 行（配置项，默认 1,000——GitHub 网页端对目录列举采用的同一上限），被截断的层级会报告 `truncated: true`，供客户端提示层级不完整。指向目录的符号链接会被跟随；断链与循环链接被跳过。

`list` 会先翻译宿主可达的输入形态：Windows 上，`/mnt/<盘符>/…` 变为盘符路径，其他 POSIX 路径在默认 WSL 发行版中以 `\\wsl.localhost\<发行版>\…` 打开；WSL 内，`C:\…` 变为其自动挂载路径，`\\wsl.localhost\<当前发行版>\…` 变为 `/…`。宿主无法到达的形态（WSL 内的其他发行版、macOS 或 Linux 上的 Windows 路径、未安装 WSL 的 Windows 宿主上的 POSIX 路径）以带 `reason` 的 `directory-unreachable` 失败。在 `listTimeoutMs` 内没有响应的层级以同样方式失败，原因为 `timeout`。

### 发现位置

`places()` 列出对话框侧栏提供的根位置，并附带宿主类型（`windows`、`wsl`、`macos`、`linux`）。Windows：主目录、桌面、文档和下载（Win32 已知文件夹）、每个盘符（`GetLogicalDrives`/`GetDriveTypeW`），以及 `wsl.exe -l` 列出的每个 WSL 发行版，默认发行版在前，已停止的标为 `stopped`，Docker Desktop 的工具发行版不列出。WSL：主目录及其 XDG 文件夹、`/proc/mounts` 中的 Windows 盘符，以及当前发行版的根。macOS：主目录、`/` 和 `/Volumes/*`。Linux：主目录、`/`，以及 `/media/<用户>`、`/run/media/<用户>` 和 `/mnt` 下的挂载。

发现过程只在本地进行，也不会启动任何东西：本地盘符在 `probeTimeoutMs` 内做一次 `stat` 探测（失效的标为 `unavailable`），网络驱动器、挂载卷和发行版文件系统以 `unchecked` 列出而不触碰。每一步失败或超时都会降级为更少的位置。`discoverPlaces: false` 只返回主目录，不运行任何命令或探测。

### 创建目录

`createDirectory(path, name)` 在既有父目录下创建一个子目录。它不递归——父目录缺失是真实失败，不是要补造的层级——并且拒绝任何非单个非空白路径段的内容（`name` 不得包含分隔符，也不得为 `.` 或 `..`）。

### 可观察的失败

两个原语都拒绝非完全限定的路径——相对形态，以及 Windows 上 `isAbsolute` 会放行的无盘符有根形态（`\foo`、`/foo`）与不完整的 UNC 前缀——报 `directory-unreadable` 或 `directory-create-failed`，而不是把它解析到宿主进程工作目录之下。创建已存在的子目录时返回 `directory-exists`。宿主无法到达的路径，或超过 `listTimeoutMs` 的列举，返回带 `reason` 的 `directory-unreachable`。调用方的 `AbortSignal` 会停止进行中的扫描，因此断连或超时不会让扫描比调用方活得更久。

### 配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `maxEntries` | `1,000` | 单个列举层级的完整结果上限；隐藏行计入该上限 |
| `discoverPlaces` | `true` | `places` 是否发现盘符、卷和发行版；`false` 只返回主目录 |
| `probeTimeoutMs` | `3,000` | 每个发现步骤（一次 `wsl.exe` 命令、一次盘符探测）的上限；至少 100 |
| `listTimeoutMs` | `15,000` | 单次列举在判定为不可达前的上限；至少 1,000 |

生成的[配置目录](../../../docs/config-catalog.zh.md#squidharnesssquid-host-directory-picker-browse)是每个受支持字段及其 JSDoc 的穷尽式真源。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

### 设计理念

后端把单个目录层级流式送入一个有界、按名排序的窗口，因此无论目录有多少子项，内存都保持 O(maxEntries)：被截断的层级保留按名排序的头部、隐藏行计入上限、只探测窗口内候选，并报告 `truncated: true`。窗口插入为二分查找、满窗尾部单次比较即拒绝，因此超大型层级在头部之后的每个候选都只需 O(1)，而不是窗口扫描。

### 完全限定栅栏

`fullyQualified` 拒绝任何不指向一个与进程状态无关的固定文件系统位置的路径：POSIX 上要求 POSIX 绝对路径；Windows 上只接受盘符限定（`C:\…`）或完整 UNC（`\\server\share…`）形态。无盘符有根形态与不完整 UNC 前缀能通过 `isAbsolute`，却仍会解析到进程的当前盘符，因此后端会拒绝它们，而不是重新定位协议传入的值。

### 中止与探测

每次等待文件系统操作时，都会通过 `raceAbort` 与调用方的信号竞争，因此停滞的网络文件系统无法让已离开的调用方请求继续存活；已放弃的读取操作即使稍后结束，其结果也会被忽略。符号链接的可进入性由 `stat` 探测决定——失败即不可进入——窗口内的断链符号链接不会从窗口外回填，因为发生过驱逐本身已把层级标记为截断。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | `BrowseDirectoryPicker` 服务：列举、创建、有界窗口、错误映射、列举超时 |
| [`src/host-path.ts`](src/host-path.ts) | 按宿主类型对输入路径形态做纯翻译 |
| [`src/places.ts`](src/places.ts) | 基于注入操作的宿主分类与有界的逐宿主根位置发现 |
| [`src/wsl.ts`](src/wsl.ts) | `wsl.exe` 列表、`/proc/mounts` drvfs 条目和 `/etc/wsl.conf` 自动挂载根的解析器 |
| [`src/win32-places.ts`](src/win32-places.ts) | 延迟加载的 koffi 盘符类型与已知文件夹读取 |
| [`src/discovery-deps.ts`](src/discovery-deps.ts) | 发现过程使用的真实文件系统、命令和 Win32 操作 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

当后端约定不够用时阅读以下内容：先看 seam 定义，再看决策记录与原生替代方案。

- [目录选择 seam](../directory-picker/README.zh.md)——`browse` 能力约定与类型化错误词汇。
- [目录选择能力 seam 决策](../../../.agents/notes/archived/architecture/2026-07-28-directory-picker-capability-seam.md)——列举与创建背后的策略裁决。
- [原生后端](../directory-picker-native/README.zh.md)——面向本地操作者的 OS 选择器替代方案。
- [自适应选择器](../directory-picker-auto/README.zh.md)——两个后端之间的启动时判定。
- [生成配置目录](../../../docs/config-catalog.zh.md#squidharnesssquid-host-directory-picker-browse)——每个受支持配置字段及其源声明。

-----

<a id="model-experience"></a>
## 模型体验

无。GUI 宿主的目录选择后端不注册任何面向模型的内容。

#### KV Cache 影响

无；该包既不组装也不发送提供方请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>


这些限制说明浏览交互在何处不完整或有意不限定范围。它们是当前包约束，不是任务积压。

- **不读取 Windows 隐藏属性**——Node 的 dirent 不暴露 `FILE_ATTRIBUTE_HIDDEN`，因此在所有平台上 `hidden` 都意味着点前缀，直到原生探测值得付出相应成本为止。
- **WSL 内只有一个发行版**——WSL 宿主只能到达自己的发行版和 Windows 盘符；其他发行版需要通过 Windows 宿主访问。
- **可移动介质也会探测**——可移动盘或光驱与固定盘一样做有界的 `stat`，因此空读卡器显示为 `unavailable`。
- **全盘可浏览**——没有按部署限定的浏览根；`workspace.create` 接受任意路径，因此这里的根会限定 UX 范围，而不是安全边界。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
