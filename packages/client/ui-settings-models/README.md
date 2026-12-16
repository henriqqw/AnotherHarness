---
description: "Models settings and product-onboarding plugin for the ah web client: provider cards and health checks, API-key management, model lists, and the DeepSeek first-run dialogs."
kind: "package-reference"
---

# @anotherharness/ah-client-ui-settings-models

English | [中文](README.zh.md)

Desktop product events use the optional [product analytics service](../product-analytics/README.md); ordinary Web interactions are excluded.

## Summary

`ah-client-ui-settings-models` is the Models settings page of the ah web client: users configure API keys (stored write-only under the profile's credential reference), edit each provider's model list, add known providers or any OpenAI- or Anthropic-compatible endpoint, and check providers on demand, with one card per provider and one editor open at a time. One shared snapshot joins the provider directory, settings, model catalog, and credentials. It also walks first-run users through two ordered dialogs — a versioned preview notice and the conditional official-DeepSeek credential step.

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

Saving credentials or a custom provider preserves the selected model. The user can select an available model from the composer.

DeepSeek Account appears first and DeepSeek second in the provider list; third-party providers retain their directory order.

Open the Models page from the Settings navigation to see, in order, the combos registered under `settings.models.top`, the **Providers** section with one card per configured provider, and the entries registered under `settings.models.footer`. A whole-section provider whose key is not configured anywhere renders as its open setup card instead, but only in the first-run posture and only until the user closes that card. Each card kind owns its own open state, so closing one never discards a draft in another. With no provider configured, the section shows an empty state.

Each provider card shows the provider's glyph (a stored site icon, its bundled mark, or a monogram), its display name, the host of its base URL and its model count when known, one status dot, and **Test**, **Edit**, and a ⋯ menu with **Duplicate** and **Remove**. Until the user checks a provider the dot shows the credential state; after a check it shows the check's result. A provider with a stored catalog error remains visible with its diagnostic. Add actions are offered only for registered settings namespaces, so an unavailable namespace cannot leave a button that opens no editor. A rejected save leaves the editor open and displays the Host diagnostic.

After Apply closes an editor, its saved status appears when the current provider, settings, and credential snapshot is ready. Opening any card's editor and opening Add provider wait for that refresh, and the ⋯ menu stays disabled meanwhile. A newly opened Models section, or one retrying after a page-load failure, waits for a ready snapshot before mounting editors. A background refresh preserves an open draft while its editor remains mounted; a failed page load or provider removal can close it.

Host configuration `credentialOnboarding` defaults to `true`. The Electron preload marker suppresses automatic credential onboarding and the Web welcome notice; Models settings and explicit API-key editing remain available. The [account plugin](../ui-settings-account/README.md#desktop-onboarding) owns the Desktop introduction. Other native shells can disable only the credential step with `credentialOnboarding: false`. Host publishes this public boolean through `webserver/index-inject`, and Client validates it before registering dialogs. It is page initialization data, not a durable completion marker.

### API keys

API-key inputs start empty and use `autocomplete="new-password"` to ask browsers not to autofill saved login passwords.

The primary field on an editor card is a single **API key** input — the page never asks for an environment-variable name. A typed key stores write-only through `credentials.set` under the profile's reference, deriving `<ROUTE>_API_KEY` when the profile has none, and the pi-ai profile records that derivation as `apiKeyEnv`, so `cordis.patch.yml` never carries a key value. Leaving a new pi-ai provider's key blank saves a reference-free profile and preserves provider-native authentication (for example the Bedrock credential chain or Vertex ADC). A row labels API-key state with a green solid dot only when a referenced credential is confirmed configured, and with a red solid dot only when a named reference is confirmed missing. A successful Apply emits a local accessible status message without echoing secret material.

### Editing a provider

The collapsed 自定义设置 fold carries the curated extras: `baseURL` for both families (the deepseek placeholder shows the public endpoint), each adapter's model catalog, and the **display name** and **API protocol** of a pi-ai route the adapter does not ship. Profile `headers` remain deployment configuration in `cordis.patch.yml` or Cordis config and have no Models-page editor. The Provider ID stays fixed: it is the settings key, the name every other namespace and every logged session references, and the stem of a credential reference the page cannot read back to move. Reasoning effort is deliberately not among the editable fields: it is a per-model capability, so a provider-scoped control could only be set to a value some models reject. Each model row edits `id`, optional display `name`, optional `contextWindow`/`maxTokens`, and input types; unrelated model fields survive edits.

The DeepSeek card edits the `llm-deepseek` endpoint, credentials, and model catalog. It uses Messages, with the default endpoint placeholder `https://api.deepseek.com/anthropic`.

Expand **Customized settings → Model options** to edit each model. Both provider families share the same row layout, labels, and icons: context window and max output tokens occupy two columns, and **Input types** occupies a separate row with **Text** and **Image** checkboxes. A row without an input declaration displays the installed model’s input types, then the provider default, then Text. Known pi-ai providers load their installed catalog without endpoint I/O; opening a row does not write an override. Explicit input selections take precedence, including text-only overrides of vision models. Checkbox edits save the selected types, with at least one type required. DeepSeek writes `inputModalities`; pi-ai writes `input`. Unchecking Image for DeepSeek also removes `imagePixelBudget` and `imageMaxBytes`, because the adapter rejects those limits without image input. Clearing the input field in `cordis.patch.yml` restores adapter inheritance; **Restore default models** resets the entire catalog override. Declare only input types the upstream model can actually process.

### Adding and deleting providers

**Add provider** opens a dialog in two steps. Step 1 is a grid of the known providers that no layer configures yet, each with its glyph and display name (a pi-ai catalog route shows the catalog's name, such as "Moonshot AI"), plus **Other (OpenAI/Anthropic-compatible)** while `llm-pi-ai` is mounted and declares a protocol. Picking a known provider opens step 2 with the base URL and protocol its adapter reports, above the provider editor; **Connect** saves the profile and the key, and **Back** returns to the grid. **Other** asks for a name, a **Provider ID** derived from the name until the user edits it, a base URL, a protocol guessed from the URL until the user picks one (Anthropic Messages when the path ends in `/anthropic` or the host is `anthropic.com`, OpenAI Chat Completions otherwise), and an optional key. An ID that is invalid, already taken, or equal to `combo` is refused at the field, and the base URL must be a parseable HTTP or HTTPS URL; localhost, IP literals, and custom ports remain valid. **Connect** lists the endpoint's models through the `llm/discoverModels` Remote with the typed key; a 401, 404, or 405 is retried once with the other protocol, and the one that lists models is kept. Then one settings write stores the whole profile with the listed models, and the key is stored under `<ROUTE>_API_KEY`. Nothing is written when the listing fails or lists no models. If the key write fails after the profile landed, Connect retries only the key. After a provider connects, the dialog closes and the page reloads; the new card is not checked until the user clicks **Test** or **Check all**.

**Duplicate** opens the dialog on **Other** with the provider's name followed by "copy", its base URL, and its protocol; it is disabled for a provider whose adapter reports no base URL, such as DeepSeek. **Remove** asks first in a confirm dialog that says whether the stored API key goes too. Confirming hides the card at once and shows an undo notice; **Undo** brings it back and nothing is written. The removal is written once, when the notice ends, when another removal starts, or when the page unmounts. A card is removable only when the user layer alone carries it, since removal restores the composition base. A refused removal brings the card back and names the failure on the page.

### Provider health and site icons

Provider health comes from the Host's `providerHealth` Remote, which exists only while llm-health is mounted; without it the page offers neither **Test** nor **Check all**. **Test** checks one provider and **Check all** checks every active one. Each check runs only on that click: opening the page, editing, searching, and viewing icons send nothing. Results stay in the page's memory, so a reload clears them. The card's status line words each result as llm/0004 lists it, for example "Connected · 12 ms · 3 models · key not verified", "Key rejected (401)", or "Rate limited · try again after 10:42" in local time. While some provider's last check was `auth`, the Models item in the Settings navigation shows the attention dot. The same health views reach the `settings.models.top` and `settings.models.footer` seats as the `health` owner prop.

A pi-ai provider's editor offers **Use site icon** while provider health is available. Only that click asks the Host to fetch the favicon of the provider's own origin; a PNG, ICO, or SVG of at most 64 KB is stored as a data URI in the profile's `icon` field and rendered through `<img>`, and any failure shows its reason and stores nothing. **Remove icon** unsets the field.

A chat failure row whose code is `AUTH`, `MISSING_CREDENTIAL`, `RATE_LIMIT`, `QUOTA`, or `ACCOUNT_QUOTA` and whose turn names its provider shows **Open provider settings**, which opens Settings on Models at that provider's card through `settingsNavigation`. Settings search finds each configured provider by name and route id.

### First-run dialogs

After the versioned notice step completes, the DeepSeek step projects first-run readiness from the same joined snapshot. ANY provider the user can already reach ends it without rendering; only a user with none is asked for the official DeepSeek key. Configure later completes only this coordinator pass, and an absent adapter, inactive route, failed join, read-only deployment, or unusable capability completes the step without rendering — Models remains the diagnostic surface.

### Extension slots

The section declares three seats for plugins distributed outside this repository, typed in [`src/client/slot-contract.ts`](src/client/slot-contract.ts) and exported from `./client`. `settings.models.provider-card` (keyed) renders inside every card that shows a directory row — a saved provider's card, its first-run setup posture, and step 2 of Add provider for a known provider — dispatched with `entryKey = settingsNs` and owner props carrying the row's `ConfigurableProviderView`, its configured state, and its confirmed api-key credential state, so one registration under an adapter family's namespace receives every card of that family, hand-declared routes included; the Other step has no directory row yet and dispatches nothing until saved. `settings.models.top` (list) renders above the Providers section and `settings.models.footer` (list) below it; both receive the `health` owner prop, a map from route id to the dot state and status line of that route's latest check. A registrant activates through `ctx.slots.inject` with a type-only import of this package's `/client` entry; without registrants the seats render nothing.

The Models page includes **DeepSeek Account** (`deepseek-account`, **DeepSeek 账号** in Chinese). Its editor exposes the shared DeepSeek model catalog without API-key or base-URL inputs, and saves that catalog under the account route's own settings section (`llm-deepseek-account` by default), so an account edit never rewrites the `llm-deepseek` section the official route reads. The account row is hidden when its available model catalog is empty, including before sign-in and after sign-out; it returns when account models become available.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The page never holds a full settings section: it holds only the REDACTED descriptor, so every edit lands as `settings.mutate` path ops against the stored section — a set per changed field, an unset per cleared one, and a single unset for a deleted provider row.

### Validation

A typed API key is judged on its own field: after trimming, it must be non-empty and every character must be printable ASCII (`[\x21-\x7E]`), which is exactly what an HTTP header value can carry — the twin of `normalizeApiKey` in `@anotherharness/ah-llm`, mirrored here because the source-plane split forbids importing it. A value matching a pasted `NAME=value` environment line or wrapped in matching quotes is refused as the same format failure. Empty ids, duplicate ids, empty explicit names, and unreadable, non-positive, or fractional capacities fail before any write. DeepSeek's `models` is one replace-by-value array: the editor shows inherited effective rows until the first model edit materializes the complete array in the user layer, while reset unsets that override.

### Concurrency and credentials

Each settings write carries the card's current `revision`, so a concurrent write from another tab or an external `cordis.patch.yml` edit is refused as `settings/conflict`. After settings commit, the card adopts the returned redacted user subtree and revision before storing the credential, so a failed credential stage retries only that stage. Deletion removes a configured, writable credential only when the profile names the page's derived `<ROUTE>_API_KEY` target, then unsets the profile; both operations are idempotent. Once loaded, the page subscribes to forwarded `settings/document-updated`, `credentials/reference-updated`, and `llm/adapters-updated` owner events, plus local `connection/reset`, so external edits converge without polling.

Concurrent `ModelsSettingsStore.load()` callers resolve after the current refresh publishes its ready or error snapshot, including callers whose reads were superseded. Older responses cannot publish or settle callers; a refresh started synchronously by a snapshot subscriber owns the waiting callers. Expected Remote failures remain snapshot diagnostics, while an unexpected rejection of the current read rejects its waiting callers.

### Onboarding coordinator

The notice step owns its exact copy in `src/client/locales.ts` and its acknowledgement version in `src/onboarding-copy.ts`; on loopback it compares and writes `ui-settings-general.welcomeNoticeVersion` through the shared configuration form, and only an explicit Continue records the current version. Users who acknowledged an earlier version see the current notice again. A non-loopback browser cannot use that Host-only namespace, so acknowledgement is process-local and the notice returns after reload. The DeepSeek step targets `deepseek-official` in `llm-deepseek` and renders the existing `ProviderEditor` in credential-only mode inside the shared onboarding modal; `credentials.set` stays the only secret write, and no provider settings are changed.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

These pages cover the settings base, the seams this page joins, and the design rationale.

- [ui-settings](../ui-settings/README.md) — the domain base whose scope and schema services this page builds on.
- [settings](../../settings/README.md) — the durable user-settings seam and its file provider.
- [credentials](../../credentials/README.md) — the credential-reference seam this page writes keys through.
- [llm](../../llm/README.md) — the adapter registry whose providers this page configures.
- [Web config plane](../../../.agents/notes/archived/architecture/2026-07-30-web-config-plane.md) — the hand-written editor's design rationale.

-----

The `settings.models.sign-in` slot lets account login offer a choice before the credential editor; without a contributor the editor renders directly. Closing the account choice completes the whole onboarding step. Explicit reopening from the account menu enters the same editor even when a provider is already configured.

<a id="model-experience"></a>
## Model Experience

None, as the package is a browser-side UI plugin layer that registers nothing model-facing.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define the editor's field coverage and the page's reach; they are current package constraints, not a settings roadmap.

- **Only the API key and curated fold fields are editable on the card** — the hand-written editor traded schema-generic field coverage for the mockup layout. Retry policy, timeouts, DeepSeek model descriptions, and other advanced fields remain in `cordis.patch.yml`; existing model fields the editor does not show are preserved.
- **Credential cleanup is intentionally narrow** — deleting a row removes the configured, writable credential only when its reference is the exact `<ROUTE>_API_KEY` target this page derives. Custom references, environment credentials, and unidentifiable targets are retained because the row cannot prove ownership of them.
- **Only pi-ai routes can be hand-declared** — the Other step writes into `llm-pi-ai`, the one namespace whose profiles describe a whole provider. A `llm-deepseek` route is a composition fact, not something this page can create.
- **The Other step adopts every listed model** — Connect stores all the models the endpoint lists; trimming the list or tuning a model's capacities happens afterwards in Edit.
- **Interrogation covers OpenAI-compatible and Anthropic Messages endpoints** — OpenAI protocols accept a standard `data` array or an enriched `models` map, while Anthropic uses its native model-listing route; every other protocol reports that it cannot be asked and its models are entered by hand.
- **Undeclared live routes render nowhere** — a route registered without a configurable-provider declaration has no settings address; it stays visible in pickers but not on this page's rows.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
