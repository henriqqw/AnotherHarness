---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-15-title-source-kind-rename

[English](2026-12-15-title-source-kind-rename.md) | 中文

## 概述

确认会话标题模型的消息来源类型从 `dsh-session-title-llm` 更名为 `ah-session-title-llm`，该更名发生在 AnotherHarness 从 DeepSeek Harness 导入时。导入还改写了四个较早 schema 快照中的该字面量，使其不再规范，也与记录的摘要不符；这些快照已恢复为记录时的值，因此本记录首次带入新类型。Session 格式版本不变。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-15-title-source-kind-rename
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-10-05-working-directory-attribution"
    after: "a559bf60f733be2b4350046dd20ebd15eacea3a23c409a5bc0462c015901d69e"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-10-05-working-directory-attribution"
    after: "7db1a8fe825a5fc119ba21f9258ca645b7be6c837062746afa942ad1ac57d289"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-10-07-title-reasoning-effort"
    after: "b9584ff5dba8cf5a4534fb0aaad8426dc98af0b7a43ae99bed0f56bbf4d505cf"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-10-05-working-directory-attribution"
    after: "1b4a806861b4dd316e6268d2b776d979a6803857ffb140d9ae8ae671b137ffa7"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

受影响的路径是 `user/message`、`developer/message`、`agent/inbox/spliced` 插入消息以及 `session/title-llm-request` 消息的来源联合，其中 `ah-session-title-llm` 取代 `dsh-session-title-llm`。这些来源槽位保持 session-source-attribution 策略，原样保留未知类型而不作解释。原生 V4 接纳要求持久化标题请求的唯一消息来自标题生产者，并同时接受 `ah-session-title-llm` 和历史上的 `dsh-session-title-llm`，因此更名前记录的 V4 日志仍可读取，并保留原值。较旧的 V4 读取器在消息来源槽位中把 `ah-session-title-llm` 作为未知归属保留，但其标题请求接纳只接受 `dsh-session-title-llm`：读取含新标题请求的日志时，它会以 Session 格式错误拒绝，发生在执行、变更或恢复截断之前。不含标题请求的日志照常读取。无需提升 Session 格式版本。

<a id="verification"></a>
## 验证

四个已恢复快照中的全部 23 个根（其中 13 个含该字面量）重新规范化后保持不变，并与记录的摘要一致；已定稿的 V4 检查点保留其记录的摘要。`verify-persistence-changes`、`verify-persistence-catalog`、`verify-persistence-releases`、`verify-persistence-formats` 与 `verify-session-format-catalog` 均通过。持久化脚本测试通过：10 个文件、336 个测试。session-format-v3-to-v4 测试通过：20 个文件、389 个测试，其中包括接纳来源为 `dsh-session-title-llm` 的标题请求的原生关系测试。

<a id="dev-note"></a>
## 开发备注

无。
