# 0004 — Settings redesign

| Field | Value |
| --- | --- |
| Status | approved |
| Area | client (ui-settings, ui-settings-general, ui-settings-models, ui-llm-limits, ui-primitives, ui-theme, ui-agent-preset, ui-settings-plugins, ui-settings-usage, ui-model-selection); llm (llm-health, llm-pi-ai); session-usage; host plugin-inventory |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | [spec client/0001](0001-anotherharness-brand-identity.md) (brand; AC-9 allows provider marks in provider integrations), [spec session/0002](../session/0002-local-usage-dashboard.md) (Usage), [spec skill/0001](../skill/0001-skill-catalog-sources.md) (Skills page, F4), [spec llm/0003](../llm/0003-named-model-combos.md) (combos), [spec llm/0004](../llm/0004-provider-health-check.md) (health checks), [spec llm/0002](../llm/0002-user-configured-model-fallback.md), [spec privacy/0002](../privacy/0002-user-data-privacy-by-default.md) |

The user approved this design in conversation on 2026-12-15, including the answers recorded under [Open questions](#open-questions).

## Problem

Settings outgrew its dialog.

- **Shell.** The panel is at most 800 px square (`packages/client/ui-settings-general/src/client/SettingsRoot.module.css:85-90`) with one flat nav list. A small square marker on a nav item marks the active page (`:171-177`), so the same mark cannot signal a problem.
- **Inconsistent pages.** Each page draws its own header, cards, scrolling, and save behavior. Some controls save at once and others wait for a button, with no cue. Secondary text is faint, a disabled primary button looks like a faded brand color, badges pile up, and long titles are cut off.
- **Models page.** It shows raw route ids such as `moonshotai` (`packages/llm/llm-pi-ai/src/index.ts:143`). It has no provider icons and no way to test a key. Its add flow is a mode switch inside one card.
- **No way in from outside.** Settings has no search and no deep links. A rate-limit or key error in the chat cannot take the user to the provider that failed.

## Goals

- **Shell.** A larger, responsive dialog with grouped navigation, settings search, deep links, and `Ctrl+,`.
- **One page anatomy and one save model** for every page.
- **Models page:**
  - combos on top ([spec llm/0003](../llm/0003-named-model-combos.md));
  - provider cards with icons and health ([spec llm/0004](../llm/0004-provider-health-check.md));
  - a two-step add flow.
- **The other pages** (General, Built-in plugins, Agent presets, Usage, Skills) adopt the same anatomy, with the improvements listed under [User-visible behavior](#user-visible-behavior).
- **Accessible, localized copy:** AA contrast, and every string in English and Chinese.

## Non-goals

- New settings values beyond those named here, and changes to the settings document format.
- A visual theme change beyond the rules in AC-11; [spec client/0001](0001-anotherharness-brand-identity.md) still owns the brand palette.
- Writing agent presets directly; the preset registry stays read-only from the client.
- Fetching any icon automatically, or through a third-party favicon service.
- The Skills page content, which F4 delivers with [spec skill/0001](../skill/0001-skill-catalog-sources.md).

## User-visible behavior

### Shell

- **Size.** Settings opens as a dialog up to 1100 px wide and 85% of the viewport tall. Below 900 px of viewport width it fills the window.
- **Navigation.** The nav lists icons in four groups:
  - **General:** Account first when it is shown, then General;
  - **AI:** Models, Agent presets, Skills;
  - **Extensions:** Built-in plugins;
  - **Data:** Usage.

  The active page has the brand's active-navigation fill and `aria-current`. A dot beside a nav item means only "needs attention", for example unsaved changes or a rejected key, and it has an accessible label.
- **Search.** A search field above the nav matches setting rows on every page by name and keywords. Choosing a result opens its page, scrolls to the row, and highlights it briefly; with reduced motion, the highlight is a static outline.
- **Deep links** open Settings at a page, or at a row such as one provider card:
  - the composer model picker gains "Manage models…" as its last item;
  - a chat error row for `AUTH`, `MISSING_CREDENTIAL`, `RATE_LIMIT`, `QUOTA`, or `ACCOUNT_QUOTA` gains "Open provider settings".
- **Shortcut.** `Ctrl+,` opens Settings on Windows and Linux in both the desktop app and the browser. macOS keeps `⌘,` in the desktop app and `⌘⌥,` in the browser, which reserves `⌘,`.

### Page anatomy and saving

- **Anatomy.** Every page has:
  - a title, a one-line description, and its primary action at the top right;
  - sections with headers;
  - one scroll area under a sticky page header;
  - the same card and empty-state components as every other page.
- **Simple controls** (switches, selects, segmented controls) apply at once and show a "Saved" toast.
- **Credentials and multi-field forms** apply only on an explicit Connect or Save. While such a form has unsaved changes, a sticky footer offers Discard and Save, and leaving the page asks whether to discard.
- **Destructive actions** sit in a ⋯ menu. They ask for confirmation, then show an undo toast; the change is written when the toast ends, when the user leaves the page, or when Settings closes.

### Models

- **Combos** come first:
  - Each combo card shows its name and its entries as chips with health dots, plus Edit and a ⋯ menu (Duplicate, Delete).
  - The editor names the combo, derives its id, picks entries from a searchable list of every provider's models, reorders them by drag or by keyboard, sets each entry's effort, and flags entries that cannot route.
  - It replaces the "Fallback models" chain editor card (F2 UI, pending).
- **Providers** follow, one card each, showing:
  - the provider's icon, display name, base URL host, model count, and a status dot;
  - Test, Edit, and a ⋯ menu with Duplicate and Remove.

  The page header has Add provider (primary) and Check all.
- **Fallback for other models** is a collapsed card below the providers. It edits llm/0002's global chain and its advanced fields, so the chain stays editable for ordinary models.
- **Add provider** takes two steps:
  1. A grid of known providers, with their icons and display names, plus "Other (OpenAI/Anthropic-compatible)". Choosing one fills in its base URL and protocol.
  2. Paste the key, plus the base URL and protocol for Other. The provider id comes from the name and stays editable. Connect saves the provider and fetches its models.

  For Other, the protocol is guessed from the URL and confirmed at Connect.
- **Icons.** Known providers show their bundled mark. Others show a colored monogram. In Edit, "Use site icon" fetches the icon from the provider's own site, only when clicked.

### Other pages

- **General.** Sections in order: Appearance, Sessions, Language, Shortcuts, and a final About & advanced section with developer tools and the current version. Each row shows Reset when its value differs from the default, and the font-size row shows a live preview.
- **Built-in plugins.** Each plugin shows its friendly name with its technical id beneath. Plugins are grouped by category, with Other last, and filter chips narrow the list by state and category. Every disabled plugin says why.
- **Agent presets.**
  - Titles show in full, with at most one badge each.
  - "+ New preset" sits at the top.
  - Each preset offers Use and Duplicate, plus Edit for a custom preset or View configuration for a built-in one.
  - Duplicate and Edit open a new Creator conversation with the request already typed, and nothing is sent until the user sends it.
- **Usage.**
  - The heatmap spans the page width, with month labels, a legend, and tooltips.
  - A period selector offers 7 days, 30 days, 84 days (the default), and All.
  - Model rows show provider icons, and each row links to its provider.
- **Skills.** It uses the same anatomy when F4 is present.

## Acceptance criteria

- **AC-1** — Given a viewport at least 900 px wide, when Settings opens, then the dialog is at most 1100 px wide and 85vh tall, with the nav beside the content. Below 900 px it fills the viewport.
- **AC-2** — Given the registered sections, when the nav renders, then the groups and their contents are General (Account first when shown, then General), AI (Models, Agent presets, Skills), Extensions (Built-in plugins), and Data (Usage), each item with its icon. The active item carries `aria-current` and the active fill, and no dot.
- **AC-3** — Given a page with unsaved changes or a problem it reports, such as a provider whose last check was `auth`, when the nav renders, then that item shows an attention dot with an accessible label. Given no such state, no item shows a dot.
- **AC-4** — Given rows registered with localized labels and keywords, when the user types into the search field, then matching rows from every page are listed. Choosing one opens its page, scrolls `[data-settings-row]` into view, and highlights it. No match shows an empty state.
- **AC-5** — Given `settingsNavigation.open({ section: 'models', anchor: 'provider:openai' })`, when it is called, then Settings opens on Models with that card in view. The picker's "Manage models…" opens Models. The "Open provider settings" action on an `AUTH`, `MISSING_CREDENTIAL`, `RATE_LIMIT`, `QUOTA`, or `ACCOUNT_QUOTA` error row opens the card of the provider that failed.
- **AC-6** — Given each platform, when the user presses the default shortcut, then Settings opens: `Ctrl+,` on Windows and Linux, desktop and web; `⌘,` in the macOS desktop app; `⌘⌥,` in macOS browsers. The binding stays editable on the Shortcuts row.
- **AC-7** — Given any Settings page, when it renders, then it uses `SettingsPage`, with its title, one-line description, and top-right primary action where the page has one, plus section headers, a single scroll area, and a sticky header. Its cards and empty states are `SettingsCard` and `EmptyState`.
- **AC-8** — Given a switch, select, or segmented control, when the user changes it, then the value is written once, a "Saved" toast appears, and no footer appears.
- **AC-9** — Given a multi-field form or credential form with changes, when it renders, then a sticky footer offers Discard and Save: Save writes the form once, Discard restores the stored values, leaving the page asks before discarding, and the page's nav item shows the attention dot.
- **AC-10** — Given Remove or Delete in a ⋯ menu, when the user confirms, then the item disappears and an undo toast appears. Undo restores the item and nothing is written; otherwise the change is written once, when the toast ends, when the page changes, or when Settings closes.
- **AC-11** — Given the Settings styles in both themes, then secondary text meets 4.5:1 contrast computed from the token values, descriptions are 13–14 px, buttons, inputs, selects, and segmented controls share one control height, a disabled primary button is neutral gray, a card or row shows at most one badge, and a long provider or preset title wraps instead of truncating at 900 px.
- **AC-12** — Given the Models page, when it renders, then Combos comes first, then Providers, then a collapsed "Fallback for other models" card. Each provider card shows its glyph, display name, base URL host, model count, status dot, Test, Edit, and a ⋯ menu with Duplicate and Remove.
- **AC-13** — Given llm-fallback is served, when the user creates a combo, then the id is derived from the name, stays editable, and is flagged when invalid or taken; entries come from a searchable list of every non-virtual provider's models and reorder by drag and by keyboard; each entry offers only its model's efforts and shows its provider's health dot and any routing issue; and Save persists `combos` through the `llm-fallback` config form. Edits in "Fallback for other models" persist `chain` through the same form. Given llm-fallback is not served, both are absent.
- **AC-14** — Given Add provider, when the user picks a known provider, then step 2 opens with its base URL and protocol filled in. Given Other with a URL, the protocol is guessed from the URL. On Connect the provider is saved and its models are fetched; if the listing fails with 401, 404, or 405, it is retried once with the other protocol. An id that is taken or equals `combo` is refused before saving.
- **AC-15** — Given pi-ai catalog routes, when the grid, cards, or model picker render them, then each shows the catalog's `name` (for example "Moonshot AI") unless the profile sets a `displayName`.
- **AC-16** — Given providers with and without a bundled mark, when cards render, then a known provider shows its `simple-icons` mark in `currentColor`, any other shows a monogram whose letters and color are stable for its id, a stored site icon shows through `<img>`, and rendering sends no network request.
- **AC-17** — Given a pi-ai provider in Edit, when the user clicks "Use site icon", then the Host sends one credential-free `GET {origin}/favicon.ico`. A PNG, ICO, or SVG of at most 64 KB is stored as a data URI in the profile's `icon` field and rendered through `<img>`. Any other format, a larger file, a cross-origin redirect, or a failed request shows an error and stores nothing. Remove icon restores the mark or monogram.
- **AC-18** — Given the General page, when it renders, then its sections are Appearance, Sessions, Language, Shortcuts, and About & advanced, in that order; About & advanced holds the developer tools and current version rows. A row with a non-default value shows Reset, which restores the default. The font-size row previews the chosen size live.
- **AC-19** — Given the Built-in plugins page, when it renders, then each row shows its localized title with the module name beneath, rows are grouped by `category` with a missing or unknown category in Other (last), state and category chips filter the rows, and every disabled row states its reason: a load failure with its error, a condition with its expression, or turned off by the profile.
- **AC-20** — Given the Agent presets page, when it renders, then titles are never truncated and each preset shows at most one badge, "+ New preset" starts a Creator conversation, and Use sets the new-task default. Duplicate opens a Creator Session whose composer holds a localized copy request naming the preset, with nothing sent. Edit does the same with an edit request for a custom preset, and a built-in preset offers View configuration instead.
- **AC-21** — Given the Usage page, when it renders, then the heatmap spans the content width with month labels, a five-level legend, and a tooltip per day; the period selector requests `summary` with `7d`, `30d`, `84d` (the default), or `all`, and the period totals and model table follow it; and each model row shows its provider's glyph and links to that provider's card while the provider is configured.
- **AC-22** — Given F4's Skills page, when it renders, then it uses `SettingsPage`, `SettingsSection`, `SettingsCard`, and `EmptyState`.
- **AC-23** — Given the en and zh locales, when any page renders, then every string, accessible name, tooltip, and placeholder comes from a typed dictionary, and `pnpm run verify-client-ui-i18n` passes.
- **AC-24** — Given Settings is open, when the user navigates, searches, or views icons, then nothing is sent off the machine. Only Test, Check all, Connect, fetching models, and Use site icon send requests, each to the provider the user acted on.

## Contracts

### Shell and navigation (ui-settings, ui-settings-general)

- **Section options.** `settings.section` options (`packages/client/ui-settings/src/client/contract/slots.ts:46-57`) gain:
  - `group: 'general' | 'ai' | 'extensions' | 'data'`; an unknown group lists under Extensions;
  - `attention?: ObservableSnapshot<boolean>`;
  - `search?: SettingsSearchRow[] | (() => SettingsSearchRow[])`.

  `attention` is a live observable rather than a boolean, because re-registering a section remounts its open page and would drop the page's edits. `search` may be a thunk so its labels follow the locale, as `label` does. The shell's `navIcon(id)` (`SettingsRoot.tsx:32`) maps the new ids.
- **Slot-specific options.** These members are slot-specific, so `ui-slots` gains `options` on a `SlotMap` entry: `register` accepts them for that slot alone, and the owner reads them with `slotOptionsOf(key, entry)`. The client catalog lists them under the slot's register options.
- **Section owner props.** The section component receives two optional callbacks beside `close`. `saved()` shows the Saved toast after an instant write. `setUnsaved(unsaved)` marks the page as having unsaved edits, which shows the attention dot and makes leaving ask first. General rows receive `saved` too.
- **`SettingsSearchRow`** is `{ anchor: string; label: string; keywords?: string[] }`, localized by its registrant. Rows render `data-settings-row="<anchor>"`. Provider cards use `provider:<route>` and combos use `combo:<id>`.
- **`settings.general.item` options** gain `section: 'appearance' | 'sessions' | 'language' | 'shortcuts' | 'about'` and `search?`. A row without `section`, or with an unknown one, renders at the end of Sessions, and a section without rows is left out. Each row renders inside a box-less `data-settings-row="<item id>"` anchor.
- **Reset.** A row draws its own Reset with `ResetButton` from `ui-primitives`, whose accessible name names the row. Reset appears on a row whose value has one fixed default: Appearance, the font sizes and font lists, work details, collapse timing, link opening, performance detail, and Composer Enter. Language follows browser detection until chosen, and Permission's default is the user's configured preset, so neither has a fixed default; a switch restores its default by toggling; and Shortcuts keeps its own Reset all.
- **The `settingsNavigation` service.** Its type is declared in the ui-settings contract, and ui-settings-general provides it from `shell-store` (`openSection`, `packages/client/ui-settings-general/src/client/shell-store.ts:23`). It has one method, `open(target: { section: string; anchor?: string }): void`. The shell waits up to five seconds for the page to render the anchored row. A call that would leave a page with unsaved changes asks first, and a call with no shell mounted does nothing.
- **Shortcut defaults.** `settings.open` (`packages/client/ui-settings-general/src/client/index.ts:180-186`) keeps `primary` + `Comma` on desktop. It sets `web:windows` and `web:linux` to `primary` + `Comma` and keeps `web:macos` at `primary` + `alt` + `Comma`.

### Shared primitives (ui-primitives)

`ui-primitives` is the only home for controls shared across plugins ([client package rules](../../packages/client/AGENTS.md)). The new primitives are:

| Primitive | Purpose |
| --- | --- |
| `SettingsPage` | The page shell. |
| `SettingsSection` | A section with its header. |
| `SettingsCard` | The card every page uses. |
| `SettingsRow` | A row, with an optional Reset. |
| `EmptyState` | The shared empty state. |
| `UnsavedChangesFooter` | The sticky Discard and Save footer. |
| `OverflowMenu` | The ⋯ menu with a confirm step, on `Menu`. |
| `ProviderGlyph` | A bundled mark, monogram, or stored icon. |

The undo toast is the existing `Toast` with an action. Primitives own no copy: labels arrive as props. `Button`'s disabled primary variant becomes neutral gray in both themes. Secondary-text and control-height tokens move to `ui-theme`.

### Models (ui-settings-models, ui-llm-limits, llm-pi-ai, llm-health)

- **New slot.** `settings.models.top` is a list with the footer's owner props, rendered above the providers. ui-llm-limits registers the Combos section there and the "Fallback for other models" card in `settings.models.footer`. Both registrations sit inside `ctx.configForms.whileServed(['llm-fallback'], …)` and write through one form. The F2 chain editor card (F2 UI, pending) moves into that footer card.
- **Display names.** In `directoryEntries`, a catalog route is declared with `catalogProvider(id)?.name ?? id` (`packages/llm/llm-pi-ai/src/index.ts:143`). A profile without a `displayName` reports that same name from `providerInfo`.
- **Profile icon.** pi-ai profiles gain `icon?: string`: a `data:image/png`, `data:image/x-icon`, or `data:image/svg+xml` base64 URI whose decoded size is at most 64 KB. The Host schema refuses anything else.
- **Site icon fetch.** `squid-llm-health` ([spec llm/0004](../llm/0004-provider-health-check.md)) gains `@Remote('siteIcon') siteIcon({ provider }): Promise<{ icon: string }>`. A new base method, `LlmAdapter.endpointOrigin(provider): string | undefined`, supplies the origin.
  - **Request.** One `GET {origin}/favicon.ico` with no credential and only the attribution `user-agent`. It follows at most three same-origin redirects, within the llm/0004 timeout.
  - **Accepted content.** The format is sniffed from the bytes (PNG signature, ICO header, or an `svg` root element), and the read stops at 64 KB.
  - **Errors.** `provider-icon/not-found`, `provider-icon/unsupported`, `provider-icon/too-large`, and `provider-icon/unreachable`.
  - **Storage.** The Remote returns the data URI. The client stores it through the provider's settings form, so the Host writes no settings.
- **Health results.** The client keeps llm/0004 results in a non-persisted store that the cards and the combo editor read.
- **Turn errors.** `TurnErrorNode` (`packages/client/ui-conversation/src/client/contract/records.ts:130`) gains `provider?: string`, taken from the turn's last `request/header`. ui-settings-models registers the "Open provider settings" entry in `conversation.chat.turn-error-actions` (`packages/client/ui-chat/src/client/contract/slots.ts:450`).

### Other pages

- **Plugin categories.** `PluginLocalizedMeta` (`packages/util/package-manifest/src/types.ts:45`) gains `category?: PluginCategory`. It is read from the package root's `package.json` `squid.category`, the manifest that also supplies the fallback `title`; a subpath plugin has no category, and an invalid value is a metadata diagnostic. The values are `'models' | 'tools' | 'context' | 'sessions' | 'agents' | 'interface' | 'integrations'`. The client localizes them, and Other collects the rest.
- **Usage period.** `UsageSummaryRequest` (`packages/session/session-usage/src/types.ts:79-84`) gains `period?: '7d' | '30d' | '84d' | 'all'`, defaulting to `'84d'`. `UsageSummary` gains `periodTotals: UsageTotals`, and its `models` covers the period. A period counts local days ending today by session/0002's day rule. `today`, `week`, `allTime`, the streaks, and the `heatmapDays` heatmap are unchanged. The client learns which providers are configured from the local `llm/listProviders` read. Until `ProviderGlyph` lands with Models, a model row shows a monogram glyph.
- **Preset drafts.** Duplicate and Edit reuse `startCreatorDraft` (`packages/client/ui-agent-preset/src/client/index.ts:201-206`). The localized request is seeded through `SessionInputResolver.requestDraftInitialization` with a `prompt` (`packages/client/ui-conversation/src/client/contract/input.ts:212-229`). This adds no registry write Remote, and no model-visible input exists until the user sends the draft. The page has no destructive action, so no preset action uses the undo window; Duplicate, Edit, and View configuration sit in the ⋯ menu beside Use.

### Persistence

No Session event or settings-document format changes. The new settings values are the optional pi-ai profile `icon` and the llm/0003 `combos`. The usage request field is optional and Remote-only.

## Design

### Shell

The panel keeps one nav column and one content column. It becomes `min(1100px, 100vw - 48px)` wide and `85vh` tall, and below 900 px it is full-screen with the nav collapsed above the content. The trailing active marker (`SettingsRoot.module.css:171-177`) is removed. The active item keeps the client/0001 active-navigation fill. The dot slot is reused for attention only, so one shape never means two things.

### Search

The index is built in the browser from the section and General-row ledgers. The labels are already localized, so the search crosses no locale boundary and sends nothing to the Host. Matching is a case- and accent-insensitive substring match over the label and keywords. Pages that are not open still contribute rows, because the rows travel with the registration and not with the rendered page.

### Deferred destructive writes

The client cannot restore a removed provider's credential, because credentials reach it redacted. So Remove is not undone by writing the old value back. Instead, the write is deferred until the undo window ends, and Undo simply cancels it. Leaving the page or closing Settings commits at once, so a hidden item is never left half-removed.

### Provider icons

`simple-icons` 16.31.0 (CC0) is already pinned in `ui-primitives`, and `SiteGlyph.tsx` renders its marks in `currentColor`.

- **Bundled marks.** `ProviderGlyph` maps route ids and well-known API hosts to these marks: Anthropic, DeepSeek (both routes), Mistral, Gemini, OpenRouter, Ollama, Moonshot AI, Kimi, Qwen, Hugging Face, NVIDIA, MiniMax, Cloudflare, GitHub Copilot, Vercel, Meta AI, Xiaomi, Perplexity, LM Studio, Alibaba Cloud, and Google Cloud.
- **Monograms.** OpenAI, xAI, Groq, Z.AI, Cerebras, Together, and Fireworks have no mark in the set, so they get a monogram. Its color comes from a fixed token palette that meets contrast, indexed by a hash of the route id.
- **Brand rules.** client/0001 AC-9 excludes provider integrations, so provider marks, DeepSeek's included, are allowed here.
- **Site icons.** They render only as `<img src="data:…">`, never as inline markup, so an SVG cannot run script or load anything.

### Add-provider protocol check

The URL heuristic picks Anthropic Messages when the path ends in `/anthropic` or the host serves Anthropic's API, and OpenAI Chat Completions otherwise. Connect confirms the choice through `llm/discoverModels` with the typed key. A 401, 404, or 405 retries once with the other protocol and adopts the one that lists models. Catalog providers skip the guess, because the catalog names their protocol. For those, Connect then runs one llm/0004 check, because their discovery answers from the catalog without contacting the provider.

### Goldens

Changed `test:web` outputs are refreshed only on Linux, never on Windows, with `SQUID_SNAPSHOT=refresh pnpm run test:web`; CI replays them on Linux. The expected outputs that change are:
- settings: `settings-chrome`, `settings-appearance`;
- models: `models-settings`, `models-settings-recovery`, `deepseek-messages-settings`, `default-model`;
- other pages: `usage-dashboard`, `agent-preset-selection`, `agent-preset-authoring`, `plugin-config`, `plugin-manager`, `shortcuts`;
- onboarding: `onboarding-deepseek-config`, `onboarding-native`, `onboarding-usable-provider`;
- every `snapshots/web/` rendering that shows Settings.

## Risks and mitigations

- **A large change across many packages.** It lands in phases behind unchanged slot names, and each page keeps its existing tests until it is migrated.
- **Deferred removal surprises a user who closes the app at once.** The window is short (8 s), and closing Settings commits first. A crash before commit leaves the item in place, which is the safe direction.
- **An icon is used as a tracking vector.** Icons are fetched only on click, credential-free, from the provider's own origin, and stored locally. Bundled marks and monograms need no request.
- **Search exposes values.** It indexes labels and keywords only, never setting values or credentials.
- **`Ctrl+,` collides with a browser binding.** No mainstream browser binds `Ctrl+,` on Windows or Linux. The binding stays editable.
- **Category metadata is missing.** Other collects untagged plugins, and the tags ship with this change for built-in packages.

## Rollout

The work lands in this order, each step without a flag:

1. **Primitives, shell, and save model.** Settings primitives and tokens; the shell, navigation, search, deep links, and shortcut.
2. **Models.** The Models page with combos (needs the llm/0003 Host change) and health (needs llm/0004).
3. **Other pages.** General, Built-in plugins, Agent presets, and Usage. Skills follows F4.

No setting is removed or renamed, so no upgrade-guide entry is needed.

## Implementation plan

1. Add the primitives and theme tokens to `ui-primitives` and `ui-theme`, with the AC-11 contrast test.
2. Extend the `settings.section` and `settings.general.item` options. Add `settingsNavigation`. Rebuild `SettingsRoot` with groups, attention, search, and the responsive panel. Change the shortcut defaults.
3. Models:
   - the `settings.models.top` slot;
   - the cards and `ProviderGlyph`;
   - the add flow;
   - the pi-ai display names and profile `icon`;
   - `siteIcon` and `endpointOrigin`;
   - the health store;
   - the turn-error action and `TurnErrorNode.provider`.
4. Combos and the fallback card in ui-llm-limits.
5. General sections and Reset rows. Plugin categories, chips, and reasons. Preset actions. Usage period and glyph links.
6. English and Chinese dictionaries, then the golden refresh on Linux.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-settings-general/tests/settings-root.client.spec.tsx`, `apps/web/tests/settings-chrome.e2e.ts` | ☑ unit and web check; golden refresh pending |
| AC-2 | `packages/client/ui-settings-general/tests/settings-root.client.spec.tsx`, `packages/client/ui-settings-general/tests/navigation.client.spec.ts` | ☑ |
| AC-3 | `packages/client/ui-settings-general/tests/settings-root.client.spec.tsx` (attention), `packages/client/ui-settings-general/tests/navigation.client.spec.ts` | ☑ shell; Models reports unsaved forms and a provider whose last check failed (`components.client.spec.tsx` AC-12 Check all, `apply.client.spec.ts`) |
| AC-4 | `packages/client/ui-settings-general/tests/search.client.spec.tsx`, `packages/client/ui-settings-general/tests/navigation.client.spec.ts` | ☑ |
| AC-5 | `packages/client/ui-settings-general/tests/navigation.client.spec.ts`, `packages/client/ui-settings-general/tests/settings-root.client.spec.tsx`, `packages/client/ui-model-selection/tests/model-select.client.spec.tsx`, `packages/client/ui-settings-models/tests/turn-error-action.client.spec.tsx` | ☑ service, shell, and error row; picker "Manage models…" still open |
| AC-6 | `packages/client/ui-settings-general/tests/navigation.client.spec.ts`, `packages/client/shortcuts/tests/configuration.client.spec.ts`, `apps/web/tests/shortcuts.e2e.ts` | ☑ unit and web check |
| AC-7 | `packages/client/ui-primitives/tests/settings-page.client.spec.tsx`, each page's component test (`ui-settings-general/tests/components.client.spec.tsx`, `ui-settings-plugins/tests/section.client.spec.tsx`, `ui-agent-preset/tests/section.client.spec.tsx`, `ui-settings-usage/tests/card.client.spec.tsx`, `ui-settings-models/tests/components.client.spec.tsx`) | ☑ |
| AC-8 | `packages/client/ui-settings-general/tests/components.client.spec.tsx`, `packages/client/ui-settings-general/tests/settings-root.client.spec.tsx` (saved toast), the General row tests in `ui-theme`, `ui-chat`, `ui-conversation`, and `ui-permission-presets` | ☑ |
| AC-9 | `packages/client/ui-primitives/tests/unsaved-changes-footer.client.spec.tsx`, `packages/client/ui-settings-general/tests/settings-root.client.spec.tsx`, `packages/client/ui-settings-models/tests/provider-form.client.spec.tsx` | ☑ footer, shell, and provider form |
| AC-10 | `packages/client/ui-primitives/tests/overflow-menu.client.spec.tsx`, `packages/client/ui-settings-skills/tests/page.client.spec.tsx`, `packages/client/ui-settings-models/tests/remove-undo.client.spec.tsx` | ☑ primitive, Skills, and provider removal; combo delete in `packages/client/ui-llm-limits/tests/combo-editor.client.spec.tsx` |
| AC-11 | `packages/client/ui-theme/tests/settings-tokens.client.spec.ts`, `packages/client/ui-primitives/tests/button.client.spec.tsx`, `packages/client/ui-primitives/tests/settings-page.client.spec.tsx` | ☑ |
| AC-12 | `packages/client/ui-settings-models/tests/components.client.spec.tsx`, `apps/web/tests/models-settings.e2e.ts` | ☑ unit; web golden refresh pending on Linux |
| AC-13 | `packages/client/ui-llm-limits/tests/combo-editor.client.spec.tsx`, `packages/client/ui-llm-limits/tests/fallback-card.client.spec.tsx` | ☑ |
| AC-14 | `packages/client/ui-settings-models/tests/add-provider.client.spec.tsx` | ☑ |
| AC-15 | `packages/llm/llm-pi-ai/tests/directory.spec.ts`, `packages/client/ui-model-selection/tests/catalog.client.spec.ts` | ☑ |
| AC-16 | `packages/client/ui-primitives/tests/provider-glyph.client.spec.tsx` | ☑ |
| AC-17 | `packages/llm/llm-health/tests/site-icon.spec.ts`, `packages/llm/llm-pi-ai/tests/config.spec.ts`, `packages/client/ui-settings-models/tests/site-icon.client.spec.tsx` | ☑ |
| AC-18 | `packages/client/ui-settings-general/tests/components.client.spec.tsx`, `packages/client/ui-settings-general/tests/navigation.client.spec.ts`, `packages/client/ui-primitives/tests/settings-page.client.spec.tsx`, `packages/client/ui-theme/tests/{appearance-row,font-size-row,font-family-row}.client.spec.tsx`, `packages/client/ui-chat/tests/transcript-view-row.client.spec.tsx`, `packages/client/ui-conversation/tests/enter-behavior-row.client.spec.tsx`, `apps/web/tests/settings-appearance.e2e.ts` | ☑ unit; golden refresh pending |
| AC-19 | `packages/client/ui-settings-plugin-inventory/tests/components.client.spec.tsx`, `packages/util/package-manifest/tests/meta.spec.ts`, `packages/boot/app-boot/tests/package-meta.spec.ts`, `packages/host/plugin-inventory/tests/inventory.spec.ts` | ☑ |
| AC-20 | `packages/client/ui-agent-preset/tests/section.client.spec.tsx`, `packages/client/ui-agent-preset/tests/apply.client.spec.ts` | ☑ unit; golden refresh pending |
| AC-21 | `packages/session/session-usage/tests/period.spec.ts`, `packages/session/session-usage/tests/service.host.spec.ts`, `packages/client/ui-settings-usage/tests/card.client.spec.tsx`, `packages/client/ui-settings-usage/tests/apply.client.spec.ts`, `apps/web/tests/usage-dashboard.e2e.ts` | ☑ unit; golden refresh pending |
| AC-22 | `packages/client/ui-settings-skills/tests/page.client.spec.tsx` | ☑ |
| AC-23 | `pnpm run verify-client-ui-i18n` and each package's locale test (`packages/client/ui-settings-general/tests/locales.client.spec.ts` for the shell and General, and the `AC-23` cases of `ui-theme`, `ui-chat`, `ui-conversation`, `ui-settings-plugin-inventory`, `ui-agent-preset`, `ui-settings-usage`, `ui-settings-skills`, `ui-settings-models`, and `ui-llm-limits`) | ☑ |
| AC-24 | `apps/web/tests/settings-chrome.e2e.ts` (network log), `packages/llm/llm-health/tests/explicit-only.spec.ts` | ☑ shell web check; Models page open sends nothing (`components.client.spec.tsx` AC-24), health explicit-only |

Each test name contains its criterion ID. Additional checks: `test:gui`, `SQUID_SNAPSHOT=replay pnpm run test:web`, `gen-client-catalog`, `gen-config-catalog`, and the root `AGENTS.md` gates.

## Open questions

None remain. These were settled with the user on 2026-12-15:
1. **Site icon.** The Host fetches `{origin}/favicon.ico` only on the user's click. It accepts PNG, ICO, or SVG up to 64 KB, stores the icon as a data URI in the provider's settings `icon` field, and renders it only through `<img>`.
2. **Usage periods.** 7d, 30d, 84d (the default), and All.
3. **Plugin categories.** An optional `category` on `PluginLocalizedMeta`, with Other as the fallback group.
4. **Presets.** Duplicate goes through the Creator-draft flow, and Edit of a custom preset follows the same flow.
5. **General.** Developer tools and the current version move to a final About & advanced section. Account, when shown, sits first in the General group.
6. **`Ctrl+,`.** On Windows and Linux in desktop and web. macOS keeps `⌘,` in the desktop app and `⌘⌥,` in the browser.
