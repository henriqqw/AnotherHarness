# 0005 — Retro terminal identity

| Field | Value |
| --- | --- |
| Status | approved |
| Area | client |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | supersedes the palette, typography and material rules of [0001 brand identity](0001-anotherharness-brand-identity.md) and [0003 Field Notes](0003-field-notes-visual-language.md); owner-approved interactive prototype "retrô terminal" (2026-12-15); product rename to SQUID (spec 0007) |

## Problem

The "Field Notes" identity (olive-warm neutrals, lime accent, Plus Jakarta Sans) no longer matches the product. The owner approved a retro terminal identity for SQUID: black and one signal red, pixel display type with a monospaced interface, square corners and hairlines. Until the theme changes, every new surface (session tabs, workspace sidebar, pixel chat) would be built on the old palette and restyled twice.

## Goals

- One palette for both modes: near-black materials with a single red accent in dark mode, warm paper materials with a deep red accent in light mode.
- A monospaced interface font and a pixel display font, both bundled locally with their licenses.
- Square geometry: corner radii of 0–8px and hairline borders.
- Contrast that passes WCAG AA for every text token.

## Non-goals

- The SQUID mascot, app icons and loader art. They come from owner-supplied pixel art in a later change of this spec.
- Motion, skeletons and chat layout (spec 0006).
- Session tabs and the workspace sidebar (specs 0013 and workspace/0003).

## User-visible behavior

- Dark mode paints `#0A0A0B` pages, a `#070708` sidebar, `#111214` raised surfaces and `#1E1F22` hairlines. Text is `#E8E6E1`, `#A6A5A0` and `#85858A`. The accent is `#EF3347` with `#0A0A0B` text on it.
- Light mode paints `#F2F1EC` pages, a `#E9E8E2` sidebar and `#FAFAF7` raised surfaces. Text is `#121214`, `#45454A` and `#68686D`. The accent is `#C8102E` with white text on it.
- The accent marks primary actions, the active selection marker, links and critical errors. Success, warning and information colors are muted and used for status only.
- Interface text uses JetBrains Mono. Brand headings use Pixelify Sans. A text or code font chosen in Settings still leads its stack.
- Cards, menus, inputs and buttons have small square corners.

## Acceptance criteria

- **AC-1** — Given both modes, when the theme sheet is parsed, then label-primary, label-secondary and label-tertiary reach at least 4.5:1 on the page, the accent label reaches 4.5:1 on the accent fill, and links and accent text reach 4.5:1 on the page.
- **AC-2** — Given dark mode, then the page is `#0A0A0B`, the sidebar `#070708`, the raised layer `#111214`, the primary fill and marker `#EF3347`. Given light mode, then the page is `#F2F1EC`, the raised layer `#FAFAF7`, the primary fill and marker `#C8102E`. The pre-paint boot colors match both pages.
- **AC-3** — Given the theme sheet, then no lime or forest brand token remains and every brand token is a shade of the signal red.
- **AC-4** — Given the theme defaults, then the default text and code stacks start with `'JetBrains Mono'`, keep the CJK system families, and a user font set in Settings still leads the resolved stack.
- **AC-5** — Given the brand font sheet, then it declares local WOFF2 faces for JetBrains Mono (400, 500, 700) and Pixelify Sans (400, 500, 700), the brand family resolves to Pixelify Sans, and both SIL Open Font License texts ship next to the faces in the theme package, the Web build and the Desktop welcome build.
- **AC-6** — Given the radius tokens, then every `--dsw-radius-*` value is at most 8px, and no client or experimental component stylesheet uses a radius above 4px or a full-round shape (`50%`, `999px`) outside the named drawing details.
- **AC-7** — Given the theme's palette, base and brand font sheets, when they are scanned, then they contain no `gradient(`, `blur(`, `backdrop-filter` or `box-shadow` (carried over from 0003 AC-8). Feature sheets keep the 0003 AC-8 gate; the onboarding gradients are retired with the component language (implementation step 5).
- **AC-8** — Given every component stylesheet under `packages/client/*/src`, `packages/experimental/*/src/client` and the Web shell, then it paints no literal color (fallbacks inside `var()` included; alpha masks and the pre-theme boot palette excepted) and reads only `--dsw-*` and `--ds-*` tokens that something defines.
- **AC-9** — Given the same stylesheets, then they paint no gradient (alpha masks excepted), use blur only through the shared menu material or `--dsw-mask-blur`, and draw shadows only from the theme elevation tokens or as blurless hairlines and rings.
- **AC-10** — Given the same stylesheets, then the signal red paints only primary actions, the active or selected marker, links, carets, critical states and the named markers (highlighted menu rows, the prompt gutter, the full context gauge, the toast action, the onboarding frame, the update badge, the active tab rule, the unread marker, the focused split pane rule and the hot Session drop zone).
- **AC-11** — Given the same stylesheets, then every font family comes from the theme stacks, and the pixel display face sits only on titles, hero, wordmarks and big numbers.
- **AC-12** — Given the same stylesheets, then every looping animation is stepped, no keyframe rotates a spinner, and reduced motion turns the loops off.
- **AC-13** — Given the shared components, then state dots paint status glyphs (`•` done, `!` warning, `×` error, `◷` idle, braille while ongoing) outside the text, segmented controls, tabs and filter pills bracket only the active item (`[active]`) in the signal red outside the accessible name, Settings cards and Usage tiles are btop panels with the title embedded in the top border, upload and boot progress are block meters, and loading states use `PixelSpinner` and `PixelSkeleton`.

## Contracts

- `--dsw-static-brand-*` tokens are replaced by `--dsw-static-brand-signal`, `-signal-hover`, `-signal-deep`, `-signal-deep-hover`, `-signal-shadow`, `-signal-tint` and `-signal-tint-strong`. Aliases keep their names, so component stylesheets do not change.
- `--dsw-static-neutral-bluish-*` keeps its step names with the new charcoal-to-paper values. The 0003 rule that every step is warm (red and green ≥ blue) is retired: dark steps are neutral-cool.
- `@squidharness/squid-client-ui-theme/brand-font.css` keeps its export path and now declares the two families.
- No Session-log, configuration or settings change.

## Design

All color decisions live in `packages/client/ui-theme/src/styles/design-platform.css`: static tokens per mode, then aliases per mode. Remapping the static materials, neutral steps and brand tokens restyles every consumer through the existing aliases, as 0003 did. `base.css` owns the font stacks and radius tokens. `boot-theme.ts` owns the pre-paint colors. The Desktop welcome page has its own copy of the brand family and colors and is updated with it.

Pixelify Sans was chosen over Departure Mono, named in the planning notes, because the owner approved the prototype with it.

## Risks and mitigations

- **Red read as error.** The accent is reserved for primary actions, the active marker and links; error states use the same family, and status glyphs (spec 0006) carry the meaning without color.
- **Mono text width.** Monospaced text is wider than Plus Jakarta Sans. Truncation already uses ellipsis; surfaces that overflow are fixed in this change when found.
- **Pixel font at fractional sizes.** Pixelify Sans is used only for headings at 24px and above.

## Rollout

Ships as the default theme for both modes. The change is visual only, so no upgrade guide is needed: no command, configuration, settings key, persisted data or API changes.

## Implementation plan

1. Palette, aliases, radius tokens and boot colors (this change).
2. Font faces, licenses and build wiring (this change).
3. Tests replacing the 0001/0003 palette and font assertions (this change).
4. Mascot, app icons, loader and hero art from the owner's pixel art (later).
5. Component language: bracket labels, btop panels, status glyphs (with specs 0013 and 0006); the onboarding cards drop their gradient sweep, blur and large radii for a solid card with a signal-red frame. Client-wide token, effect, accent, type and motion scans cover every client surface (done).

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-theme/tests/brand-palette.client.spec.ts` | ☑ |
| AC-2 | `packages/client/ui-theme/tests/brand-palette.client.spec.ts` | ☑ |
| AC-3 | `packages/client/ui-theme/tests/brand-palette.client.spec.ts` | ☑ |
| AC-4 | `packages/client/ui-theme/tests/brand-font.client.spec.ts` | ☑ |
| AC-5 | `packages/client/ui-theme/tests/brand-font.client.spec.ts` | ☑ |
| AC-6 | `packages/client/ui-theme/tests/radius-styles.client.spec.ts` | ☑ |
| AC-7 | `packages/client/ui-theme/tests/brand-palette.client.spec.ts` | ☑ |
| AC-8 | `packages/client/ui-theme/tests/client-style-scan.client.spec.ts` | ☑ |
| AC-9 | `packages/client/ui-theme/tests/client-style-scan.client.spec.ts` | ☑ |
| AC-10 | `packages/client/ui-theme/tests/client-style-scan.client.spec.ts` | ☑ |
| AC-11 | `packages/client/ui-theme/tests/client-style-scan.client.spec.ts` | ☑ |
| AC-12 | `packages/client/ui-theme/tests/client-style-scan.client.spec.ts` | ☑ |
| AC-13 | `packages/client/ui-theme/tests/client-style-scan.client.spec.ts`, `packages/client/ui-primitives/tests/state-dot.client.spec.tsx`, `packages/client/ui-primitives/tests/segmented-control.client.spec.tsx`, `packages/client/ui-primitives/tests/settings-page.client.spec.tsx`, `packages/client/ui-settings-usage/tests/card.client.spec.tsx`, `packages/client/ui-attachment/tests/composer-attachments.client.spec.tsx` | ☑ |
