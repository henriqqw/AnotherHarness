---
kind: upgrade-guide
description: "AnotherHarness 更名为 SQUID：ah 命令、AH_* 变量、~/.ah、@anotherharness 包和 Python 包都改了名称。"
---

# AnotherHarness 更名为 SQUID

[English](guide.md) | 中文

## 变更

产品、命令和包都已更名。所有使用 CLI、Desktop、Web 或 SDK 的用户都受影响。

| 之前 | 之后 |
| --- | --- |
| `ah` 命令 | `squid` |
| `AH_*` 环境变量 | `SQUID_*`；`AH_*` 的值会被忽略并给出警告 |
| `~/.ah` | `~/.squid`，首次启动时自动迁移 |
| Desktop 位于 `AnotherHarness` 下的数据 | 位于 `SQUID` 下，首次启动时自动迁移 |
| `@anotherharness/ah-<name>`、`@anotherharness/ah` | `@squidharness/squid-<name>`、`@squidharness/squid` |
| 其他 `@anotherharness/<name>` 包 | `@squidharness/<name>` |
| Python `another-harness-sdk`、`import another_harness` | `squidharness-sdk`、`import squidharness` |
| Web 和 Desktop 存在 `ah.*` 键下的界面偏好 | 一次性复制到 `squid.*` 键 |

会话日志继续可用：已发布的日志原样读取，新日志记录新的插件名称。

## 迁移

1. 关闭所有正在运行的 AnotherHarness 进程，然后启动一次 SQUID。它会把 `~/.ah` 重命名为 `~/.squid`，并迁移 Desktop 的数据目录，同时打印迁移了什么。如果 `~/.ah` 和 `~/.squid` 都已存在，则不会移动任何内容：请手动合并，然后删除 `~/.ah`。
2. 在 shell 配置、`.env` 文件和 CI 中重命名导出的变量，例如把 `AH_HOME` 改为 `SQUID_HOME`。启动时，每个仍被设置的变量都会打印一行 `ignoring AH_…`。
3. 在 `~/.squid` 下的 `cordis.yml`、patch 和 overlay 文件中，把 `@anotherharness/ah-` 替换为 `@squidharness/squid-`，把 `@anotherharness/ah` 替换为 `@squidharness/squid`，把其他 `@anotherharness/` 名称替换为 `@squidharness/`。加载时会列出每个仍使用旧作用域的条目。
4. 在脚本和别名中把 `ah` 替换为 `squid`。如果 Desktop 安装过 `ah` 命令，请在 Desktop 设置中重新安装命令，并从其安装目录删除旧的 `ah` 文件。
5. Python：`pip uninstall another-harness-sdk`，`pip install squidharness-sdk`，并把 `import another_harness` 改为 `import squidharness`。
6. 运行 `squid --version` 确认，并检查启动时没有打印 `ignoring AH_…`。
