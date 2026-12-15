---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-15-limit-resume-events

English | [中文](2026-12-15-limit-resume-events.zh.md)

## Summary

Adds the llm/limit-resume-scheduled and llm/limit-resume-cancelled Session events that the resume-at-reset plugin writes when it schedules or cancels a resume.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Both are new ordinary event types; existing records and every existing event type are unchanged. Every build that contains the declarations reads them whether or not the plugin is mounted. A build from before this change refuses a Session that contains them before execution, as it refuses any unknown ordinary event. They are written only when a resume is scheduled or cancelled, are non-surface, and never reach the model. SESSION_FORMAT_VERSION does not change.

<a id="verification"></a>
## Verification

`pnpm exec vitest run packages/llm/llm-limit-resume/tests` passes, including the projection state round-trip through JSON and the scheduling, cancellation, and delivery paths that append both events.

<a id="dev-note"></a>
## Dev Note

None.
