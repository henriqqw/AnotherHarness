---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-15-model-fallback-event

English | [中文](2026-12-15-model-fallback-event.zh.md)

## Summary

Adds the llm/fallback Session event that the user-configured model fallback plugin writes before the request each route switch, restore, or exhausted chain explains.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

It is a new ordinary event type; existing records and every existing event type are unchanged. Every build that contains the declaration reads it whether or not llm-fallback is mounted, and message derivation ignores it. A build from before this change refuses a Session that contains it before execution, as it refuses any unknown ordinary event. The event is non-surface and never reaches the model; the empty default chain writes none. SESSION_FORMAT_VERSION does not change.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/llm/llm-fallback/tests passes, including the JSONL round trip with llm-fallback unmounted and a reopened log that keeps serving the last logged route.

<a id="dev-note"></a>
## Dev Note

None.
