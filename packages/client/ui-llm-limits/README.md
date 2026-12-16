---
description: "Choose whether a conversation resumes after a provider limit and schedule or cancel the resume from the failed turn; edit named model combos and the fallback model chain, and see which fallback model a Session uses."
kind: "package-reference"
---

# @squidharness/squid-client-ui-llm-limits

English | [中文](README.zh.md)

## Summary

Choose in **Settings → Models** whether a conversation resumes when a provider's rate limit or quota resets: **Off**, **Ask**, or **Automatic**. With **Ask**, the latest failed turn whose provider reported a reset time offers **Resume at {time}**; with **Automatic**, the Host schedules the resume without a click. Every mode shows a scheduled resume's time and **Cancel** on the turn. The page also edits named model **Combos** at its top and, in a collapsed **Fallback for other models** card at its foot, the chain the Host tries when a model outside any combo fails; a composer chip names the fallback model in use. Each control appears only while the Host serves its configuration: `llm-limit-resume` or `llm-fallback`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The Web bundle mounts this companion next to the Host [`llm-limit-resume`](../../llm/llm-limit-resume/README.md) plugin, which owns eligibility, scheduling, cancellation, and the resume message.

### When to choose it

Mount it wherever the Host mounts `llm-limit-resume` and a browser should choose the mode or act on a failed turn. Without it the Host plugin still works: a configuration file chooses the mode, Automatic mode still schedules, and the **Automation tasks** page still lists and deletes scheduled resumes.

### Minimal configuration

The package has no configuration of its own. The Web bundle mounts it with this client row:

```yaml
- id: ui-llm-limits
  name: '@squidharness/squid-client-ui-llm-limits'
```

The mode card edits only the Host plugin's `mode` field through the shared configuration form. It shows the accepted Host value and saves each choice at once; a refused or failed save keeps the accepted mode and shows an error. Read-only clients and a form that has not loaded cannot change it. The other fields stay in the configuration file; the [configuration catalog](../../../docs/config-catalog.md#squidharnesssquid-llm-limit-resume) lists them.

### The resume action

The failure row's action applies the rule the Host applies, from the Session's `llmLimitResume` projection view and the accepted settings, so a button appears exactly when the Host would accept the request:

- **Resume at {time}** — the turn is the Session's latest, its failure code is in `codes`, the provider reported a delay no longer than `maxDelayMs`, and the turn has no pending resume. A click calls `llmLimitResume.schedule`; a failure keeps the button and shows an error.
- **Automatic mode** — while the Host is expected to schedule the turn by itself, the row waits two seconds (`AUTO_GRACE_MS`) before it offers the click. The click covers a Host that restarted, or a switch to Automatic after the failure, when the Host schedules nothing for a failure it already saw. When the consecutive cap is reached or the turn's earlier resume was cancelled, the button appears at once.
- **Resume scheduled for {time}** and **Cancel** — the turn has a pending resume. The row shows it in every mode, so a resume scheduled before a switch to **Off** can still be cancelled. Cancel calls `llmLimitResume.cancel`; a failure keeps Cancel and shows an error.

Both times come from the failure row's own formatter, so the action and the row's reset time read the same.

### Combos and fallback models

While the Host serves the [`llm-fallback`](../../llm/llm-fallback/README.md) configuration, **Settings → Models** opens with a **Combos** section. Each combo is a card with its models as chips, each chip carrying its provider's latest health dot from the page, then **Edit** and a **⋯** menu with **Duplicate** and **Delete**. The editor takes a name, an id derived from the name until the user types one (flagged when it is not a valid id or another combo holds it), and an ordered list of models from every configured provider except the virtual `combo` route, found by search and reordered by dragging or with **Up** and **Down**. **Save** writes the whole `combos` field; **Delete** hides the card behind an undo toast and writes when the toast ends.

At the foot of the page, the collapsed **Fallback for other models** card holds the chain the Host tries when a model outside any combo fails, with the same list editor, then the advanced fields: the default and longest cooldown in seconds, whether to return to the original model, and whether a text-only model may take a request with images. Each change writes its one field through the shared configuration form; a refused or failed save keeps the accepted value and shows an error. Entries the model catalog cannot serve are flagged: a provider that is not configured, a model the provider does not list, or an effort the model does not offer. A provider whose own listing failed is not flagged.

While a fallback serves a Session, a chip below the composer names the active model and when the original model is tried again, from the Session's `llmFallback` projection view. While a model combo serves the Session, the chip names the combo and the entry in use, and while an earlier entry cools down, when it is tried again. Neither list offers the `combo` route as a provider.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

### Design concept

The resume entries register inside `configForms.whileServed(['llm-limit-resume'])` and the fallback entries inside `configForms.whileServed(['llm-fallback'])`. A served namespace is the sign that its Host plugin, Remote, and projection are mounted, so a Host without the plugin shows none of its controls. The mode card is a `settings.models.footer` entry; `ModePreference` serializes writes and publishes no optimistic value. The action is a session-scope `conversation.chat.turn-error-actions` entry whose `inject` binds the Session id into the two Remote calls. The component reads the view with `useProjection('llmLimitResume')`, formats times with the `formatTime` owner prop, and imports the rule from the browser-safe `@squidharness/squid-llm-limit-resume/client` channel, which the client bundle inlines. The Combos section is a `settings.models.top` entry and the fallback card a second `settings.models.footer` entry; both read the page's health dots from the owner props, check each entry against the Session Remote's model catalog, and write one field at a time through `FieldPreference`. The chip is a `conversation.composer.dock` entry that reads `useProjection('llmFallback')`.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Registration while the namespace is served, dictionaries, and the Remote binding. |
| [`src/client/ModeCard.tsx`](src/client/ModeCard.tsx) | Mode control and its hint. |
| [`src/client/mode-preference.ts`](src/client/mode-preference.ts) | Ordered `mode` writes and their failure state. |
| [`src/client/ResumeAction.tsx`](src/client/ResumeAction.tsx) | Failure-row button, grace period, pending resume, and Cancel. |
| [`src/client/CombosSection.tsx`](src/client/CombosSection.tsx) | Combos section: combo cards, the combo editor, and deferred delete. |
| [`src/client/FallbackCard.tsx`](src/client/FallbackCard.tsx) | Collapsed fallback card: the chain and its advanced fields. |
| [`src/client/RouteList.tsx`](src/client/RouteList.tsx) | Shared ordered model list: search, drag and keyboard order, effort, health dots, and catalog flags. |
| [`src/client/fallback-chain.ts`](src/client/fallback-chain.ts) | Catalog checks for entries and ordered `chain`, `combos`, and advanced-field writes. |
| [`src/client/field-preference.ts`](src/client/field-preference.ts) | Ordered writes of one Host field and their failure state. |
| [`src/client/FallbackChip.tsx`](src/client/FallbackChip.tsx) | Composer chip naming the active fallback model. |
| [`src/client/locales.ts`](src/client/locales.ts) | English and Chinese copy. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Resume at reset](../../llm/llm-limit-resume/README.md) — eligibility, scheduling, cancellation, and the resume message.
- [Chat](../ui-chat/README.md) — failure rows, reset times, and the `conversation.chat.turn-error-actions` Slot.
- [Settings forms](../ui-settings/README.md) — accepted Host values and ordered writes.
- [Models settings](../ui-settings-models/README.md) — the Models page and its top and footer Slots.
- [Honest rate-limit awareness](../../../.agents/notes/implemented/feature/2026-12-14-honest-rate-limit-awareness.md) — the Agent Note for this feature.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the `llmLimitResume.schedule` call its button makes; the Host [`llm-limit-resume`](../../llm/llm-limit-resume/README.md#model-experience) plugin owns the resume message the scheduled task delivers.

#### KV Cache effect

None directly; the resume reaches the model as an appended message the Host plugin owns, so this package replaces no earlier request tokens.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These constraints come from what the browser can know about the Host's own scheduling.

- **The grace period is a fixed wait** — in Automatic mode the row waits two seconds for the Host's own schedule; a slower Host can briefly show the button beside an automatic resume, and a click then returns that pending resume instead of scheduling a second one.
- **Only the mode is editable here** — `codes`, `maxDelayMs`, `maxConsecutiveResumes`, and the resume title and prompt still need the configuration file.
- **The controls need the served namespace** — a Host that does not mount `llm-limit-resume`, or does not serve its configuration, shows neither the card nor the action.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
