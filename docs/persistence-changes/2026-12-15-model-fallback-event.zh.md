---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-15-model-fallback-event

[English](2026-12-15-model-fallback-event.md) | 中文

## 概述

新增 llm/fallback 会话事件：用户配置的模型回退插件在每次切换路由、恢复主模型或回退链耗尽时，于其所解释的请求之前写入该事件。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-15-model-fallback-event
baseline: false
changes:
  - root: "event:llm/fallback"
    previous: null
    after: "9cf983964c776379e8d448b6c8882929a1ee196a4f4842bb25718846ae184e37"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

这是一个新的普通事件类型；已有记录和所有已有事件类型均不变。包含该声明的每个构建都能读取它，无论是否挂载 llm-fallback，消息推导会忽略它。早于此变更的构建会在执行前拒绝包含它的会话，与拒绝任何未知普通事件相同。该事件不进入会话表面，也不会到达模型；默认的空回退链不写入任何事件。SESSION_FORMAT_VERSION 不变。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/llm/llm-fallback/tests 通过，包括在未挂载 llm-fallback 时的 JSONL 往返，以及重新打开日志后继续使用最后记录的路由。

<a id="dev-note"></a>
## 开发备注

无。
