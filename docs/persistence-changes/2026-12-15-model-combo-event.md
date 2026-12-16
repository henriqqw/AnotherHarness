---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-15-model-combo-event

English | [中文](2026-12-15-model-combo-event.zh.md)

## Summary

Adds the llm/combo Session event that llm-fallback writes before the request each named model combo routing, switch, or exhausted combo explains.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

It is a new ordinary event type; existing records and every existing event type are unchanged. Every build that contains the declaration reads it whether or not llm-fallback is mounted, and message derivation ignores it. A build from before this change refuses a Session that contains it before execution, as it refuses any unknown ordinary event. The event is non-surface and never reaches the model; nothing writes it until the user declares and picks a combo. SESSION_FORMAT_VERSION does not change.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/llm/llm-fallback/tests passes, including the JSONL round trip of llm/combo with a combo selection and a reopened combo Session that fails with NO_ADAPTER while llm-fallback is unmounted.

<a id="dev-note"></a>
## Dev Note

None.
