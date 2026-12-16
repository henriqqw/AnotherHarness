# Agent Note: 来自用户添加来源的技能目录

Status: implemented

[English](2026-12-14-skill-catalog-sources.md) | 中文

## 问题

用户希望使用他人编写的技能，来源可能是团队仓库或共享文件夹。把它们手动复制到 `~/.squid/skills` 会与用户自己的技能混在一起，不记录任何出处，并且之后的任何编辑都会在无人察觉的情况下到达模型。技能正文会作为可信指令进入模型上下文，其脚本会通过智能体的 shell 工具运行，因此内容需要在智能体看到之前先经过审阅。Git 本身也可能在克隆期间通过 hooks、传输协议、子模块和过滤器运行代码。注册表已经能跨层合并提供方；缺少的是经过审阅的安装路径，以及智能体持续收到审阅过字节的保证。

## 决策

[`squid-skill-catalog`](../../../../packages/skill/skill-catalog/README.zh.md) 是带有 `skillCatalog` Remote 命名空间的 Host 服务，挂载在 `web-app` 配置中；[`squid-client-ui-settings-skills`](../../../../packages/client/ui-settings-skills/README.zh.md) 是它的设置区域。[规格 skill/0001](../../../../specs/skill/0001-skill-catalog-sources.md) 拥有验收标准和完整约定；本笔记保留塑造它的决策。

- **每次安装都由审阅把关。** `preview` 返回每个文件的大小、SHA-256、可执行位以及脚本和二进制标记，并返回基于排序后 `[path, executable, sha256]` 三元组的树哈希。`installSkill` 重新读取技能，哈希不同时以 `skill-catalog/changed-since-review` 拒绝，并且只写入它计算过哈希的那些字节。更新就是一次新的审阅；没有任何内容会自行刷新或更新。
- **已安装副本位于托管根目录** `squidHomePath('skill-catalog')`，与 `~/.squid/skills` 分开，后者仍是用户的编写文件夹。账本（存储域 `skill_catalog`）记录出处、提交、树哈希与每个文件的哈希，移除只删除 `<root>/installed/<name>/` 及其条目。
- **智能体只收到经过校验的字节。** 提供方 `catalog` 以排名 450 注册在注册表的全局层，并发布来自账本的元数据，因此来源之后的改动永远不会进入目录。每次加载都会重新计算托管副本的哈希，不一致时把技能标记为已修改并扣下，直到其文件重新与账本一致或用户移除它。该标记在每次检查时重新计算，而不是持久化。
- **只有对 Git 来源点击刷新才会运行 Git**，并在首次使用时解析。每次调用只允许配置的传输协议，把 `core.hooksPath` 指向空目录，禁用符号链接、fsmonitor、子模块、LFS 下载以及所有提示，并在单条命令的截止时间内运行。用户的凭据助手和 SSH agent 仍可工作，因此私有仓库不需要在应用内输入凭据。
- **来源保存在 profile 补丁中。** `addSource` 与 `removeSource` 通过设置服务写入 volatile 的 `sources` 字段，使组合配置保持为唯一的配置来源；违反 URL、ref 或路径规则的条目会让该行在加载时失败。
- **SKILL.md 解析器移入 `squid-skill`**，名为 `parseSkillMarkdown`，与 `skill-filesystem` 共用，因此两个提供方接受相同的文件。
- **Remote 方法命名为 `installSkill` 与 `removeSkill`。** 浏览器端的 Remote 命名空间服务保留了 `install`、`remove`、`has` 及其他成员；使用其中任一名称的贡献无法挂载，并会拖垮所有等待 `squid-api-remotes` 的客户端插件。
- **客户端显示源文本，从不渲染 Markdown**，因此审阅展示的就是模型收到的内容。该区域在 `skill-catalog/changed` 时重新读取，`ui-skill` 也会在同一事件上清除其按 Session 缓存的 `/` 目录。

## 考虑过的替代方案

**安装到 `~/.squid/skills`。** 预设的 `skill-filesystem` 行已经扫描该文件夹且没有启用标记，因此禁用需要另一套机制；在那里移除可能删除用户自己编写的文件；而且与编写的技能混在一起的托管副本无法做完整性检查，否则会把用户自己的编辑标记出来。

**isomorphic-git 之类的 Git 库。** 仓库中没有这类库，而且私有仓库将需要在应用内输入凭据。在禁用提示的情况下运行用户自己的 Git，可以复用其已配置的凭据。

**通过 frontmatter 调用标记启用和禁用。** 这些标记会修改审阅过的文件，完整性检查随后会把它们标记出来；而且它们控制技能如何被调用，而不是智能体能否看到它。

**放在按 Session 寻址的 `skills` 命名空间上的方法。** 目录是 Host 级的，并在任何 Session 之外运作，因此 Session 地址对每个方法都没有意义。

**持久化已修改标记。** 当用户手动恢复文件时，存储的标记可能过时；在启动、列出和加载时重新计算，可使标记始终等于文件的实际状态。

**名为 `install` 与 `remove` 的 Remote 方法。** 它们与 `addSource` 并列读起来很自然，但会与客户端命名空间服务自己的成员冲突；`installSkill` 与 `removeSkill` 正好与 `addSource` 和 `removeSource` 成对。

## 后果

用户审阅一次，之后便受到保护：智能体只收到审阅过的字节，被篡改的副本会被扣下而不是加载，并且除了用户点击的刷新之外不会访问网络。代价是每个已安装技能在其来源克隆旁多一份副本、每次更新都需要手动刷新，以及每次更新都要审阅。

有些缺口是有意保留的，并列在包的 README 中：之后通过文件或 shell 工具读取的资源文件没有单独的哈希检查；用户配置的 Git clean 与 smudge 过滤器在克隆期间仍会运行；遮蔽检查在没有工作区的情况下读取全局视图和预设视图；并且只有 `web-app` 配置挂载该目录。

## 测试

`packages/skill/skill-catalog/tests/` 中的 Host 测试为每条验收标准命名：来源校验、证明只有对 Git 来源刷新才运行 Git 的 spawn 监视、对真实本地仓库的刷新、安装与更新、提供方、移除、名称冲突与遮蔽、完整性以及技能安全性。客户端测试覆盖审阅、“已安装”与“目录”标签页、搜索、控制器和注册，`ui-skill` 测试缓存清除。`packages/api/remotes/tests/built-lib.e2e.ts` 中的构建产物测试会挂载每个 Remote 贡献，并能发现被保留的方法名。会话快照 `snapshots/session/skill-catalog-load/` 预置一个已启用、一个已禁用和一个已修改的技能，并录制一个只列出并加载已启用技能的 Session；`apps/web/tests/skills-settings.e2e.ts` 从添加文件夹到移除驱动整个设置区域。
