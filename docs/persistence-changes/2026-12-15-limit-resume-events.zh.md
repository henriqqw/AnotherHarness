---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-15-limit-resume-events

[English](2026-12-15-limit-resume-events.md) | 中文

## 概述

新增重置时继续插件在安排或取消继续时写入的 llm/limit-resume-scheduled 与 llm/limit-resume-cancelled 会话事件。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-15-limit-resume-events
baseline: false
changes:
  - root: "event:llm/limit-resume-cancelled"
    previous: null
    after: "bc804fe56fa9537b02d9d423e02cb3c68bdcfd95be02e0d8cb882fcacd0ab018"
    decision: same-version
  - root: "event:llm/limit-resume-scheduled"
    previous: null
    after: "12330dcf70d9a0e1672f28475a8fe52037df75dc29eeab087b136524e4eab93a"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

两者都是新的普通事件类型；已有记录和所有已有事件类型保持不变。包含这些声明的构建无论是否挂载该插件都能读取它们。早于本次变更的构建会在执行前拒绝包含它们的会话，与拒绝任何未知普通事件一致。它们只在安排或取消继续时写入，不属于界面消息，也从不到达模型。SESSION_FORMAT_VERSION 不变。

<a id="verification"></a>
## 验证

`pnpm exec vitest run packages/llm/llm-limit-resume/tests` 通过，包括投影状态经 JSON 往返，以及追加这两个事件的安排、取消和投递路径。

<a id="dev-note"></a>
## 开发备注

无。
