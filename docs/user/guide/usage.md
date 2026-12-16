# Usage dashboard

English | [中文](usage.zh.md)

Settings → **Usage** adds up the tokens of every conversation on this machine. The Host computes it from local conversation logs; nothing leaves the machine and no price list is loaded, so the section shows tokens, not cost.

## Open the section

Open **Settings** and choose **Usage**, after Skills. The section appears only when the running composition includes the usage service; the shipped Web app does.

Days are local days in your browser's time zone, and a week starts on Monday.

## What it shows

- **Period**: the control at the top right picks 7 days, 30 days, 84 days (the default), or All. The period total, Efficiency, and Models follow it; the other figures do not.
- **Today**, **This week**, and the period total: total tokens and requests.
- **Heatmap**: the last 84 days in 12 week columns across the page, with month labels and a legend from Less to More. An empty cell had no usage; the other cells have levels 1–4 by quartile of the days with usage, so one heavy day does not flatten the rest. Hovering a cell shows its date and total, which is also its accessible name.
- **Current streak** and **Best streak**: consecutive days with usage. The current streak still counts when today has no usage yet and yesterday had some.
- **Models**: one row per provider and model in the period, led by the provider's glyph, with requests, input, output, reasoning, cache-read, cache-write, and total tokens. Summaries written by compaction form their own row, so you can see what summarizing cost each model. Reasoning shows "—" when the provider did not report it separately. While a provider is configured, its row's name opens that provider's card in Models.
- **Efficiency**: cache hit, output speed, and time to first token, for the period and per model. Hover each for its formula. "—" means nothing was measured.

## How tokens are counted

- Each provider-reported request counts once. A failed attempt that was retried counts as its own request; a request whose usage was not reported counts as a request without tokens.
- Forked conversations, including the ones that editing or rewinding a message creates, repeat their parent's history. The dashboard counts that inherited history once, in the parent, so a fork's own pills can show more than the dashboard attributes to it.
- **Cache hit** is cache read ÷ (input + cache read). The chat's cache pill also counts cache writes in the denominator, so the two values can differ.
- Usage is grouped by hour. In a time zone with a :30 or :45 offset, up to 45 minutes of usage near midnight can land on the neighboring day.
- Model calls that conversation logs do not record, such as title generation, are not counted.

## Indexing

Conversations started before the dashboard existed have no stored usage index. The first time you open the section, it reads them in the background, a few at a time, and shows "Indexing N conversations…" while the totals fill in. Each conversation is read once; later visits use the stored index. Conversations that could not be read are counted in a notice.

The index keeps one row per model for each active hour, so a conversation used every day for a year holds a few thousand small rows.

## Deleting and archiving

Deleting a conversation removes its usage, and an open Usage section refreshes. Archived conversations still count.

## Configuration

The Host plugin `@squidharness/squid-session-usage` accepts `backfillConcurrency` (conversations read at once while indexing, default 2) and `heatmapDays` (heatmap length, a multiple of 7, default 84). See the [package README](../../../packages/session/session-usage/README.md).
