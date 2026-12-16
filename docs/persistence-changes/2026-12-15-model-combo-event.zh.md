---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-15-model-combo-event

[English](2026-12-15-model-combo-event.md) | 中文

## 概述

新增 llm/combo 会话事件：llm-fallback 在每次命名模型组合的路由、切换或组合耗尽时，于其所解释的请求之前写入该事件。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-15-model-combo-event
baseline: false
changes:
  - root: "event:llm/combo"
    previous: null
    after: "27cf8cb3042fb91ee0f090b777eba8c92d1206f6957311c5645fee0ab6c86403"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

这是一个新的普通事件类型；已有记录和所有已有事件类型均不变。包含该声明的每个构建都能读取它，无论是否挂载 llm-fallback，消息推导会忽略它。早于此变更的构建会在执行前拒绝包含它的会话，与拒绝任何未知普通事件相同。该事件不进入会话表面，也不会到达模型；在用户声明并选择组合之前不会写入任何事件。SESSION_FORMAT_VERSION 不变。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/llm/llm-fallback/tests 通过，包括 llm/combo 与组合选择的 JSONL 往返测试，以及在未挂载 llm-fallback 时重新打开的组合会话以 NO_ADAPTER 失败的测试。

<a id="dev-note"></a>
## 开发备注

无。
