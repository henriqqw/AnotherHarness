---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-15-title-source-kind-rename

English | [中文](2026-12-15-title-source-kind-rename.zh.md)

## Summary

Acknowledges the rename of the session-title model's message source kind from `dsh-session-title-llm` to `ah-session-title-llm`, made when AnotherHarness was imported from DeepSeek Harness. The import also rewrote that literal inside four earlier schema snapshots, leaving them non-canonical and out of step with their recorded digests; those snapshots are restored to their recorded value, so this record is the first to carry the new kind. The Session format version is unchanged.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

The affected paths are the source unions of `user/message`, `developer/message`, `agent/inbox/spliced` inserted messages, and `session/title-llm-request` messages, where `ah-session-title-llm` replaces `dsh-session-title-llm`. Their source slots keep the session-source-attribution policy, which preserves an unknown kind without interpreting it. Native V4 admission requires a durable title request's single message to come from the title producer and accepts both `ah-session-title-llm` and the historical `dsh-session-title-llm`, so V4 logs recorded before the rename stay readable with their original values. An older V4 reader preserves `ah-session-title-llm` in message source slots as unknown attribution, but its title-request admission accepts only `dsh-session-title-llm`: it refuses a log that contains a new title request with a Session format error while reading, before execution, mutation, or recovery truncation. Logs without title requests read as before. No Session format bump is required.

<a id="verification"></a>
## Verification

All 23 roots in the four restored snapshots, 13 of which carry the literal, re-canonicalize to themselves and match their recorded digests, and the finalized V4 checkpoint keeps its recorded digests. `verify-persistence-changes`, `verify-persistence-catalog`, `verify-persistence-releases`, `verify-persistence-formats`, and `verify-session-format-catalog` passed. The persistence script tests passed: 10 files and 336 tests. The session-format-v3-to-v4 tests passed: 20 files and 389 tests, including a native relationship test that admits a title request sourced from `dsh-session-title-llm`.

<a id="dev-note"></a>
## Dev Note

None.
