# 0006 — Pixel chat and motion

| Field | Value |
| --- | --- |
| Status | approved |
| Area | client |
| Owner | henriqqw |
| Created | 2026-12-15 |
| Related | builds on [0005 retro terminal identity](0005-retro-terminal-identity.md); owner-approved prototype "retrô terminal" (2026-12-15) |

## Problem

After 0005 the colors and type are retro, but movement and loading still belong to the old identity: an SVG ring spinner, a jellyfish SVG in the running status, rounded chat bubbles, and a plain "Loading history…" line that flashes on fast loads. Motion durations and curves are spread over three upstream variables with no reduced-motion rule.

## Goals

- One motion scale: smooth curves for geometry, stepped frames for ornament.
- One frame clock for every ornament on the page, paused when hidden or off screen and off under reduced motion.
- Pixel primitives that any surface can reuse: braille spinner, block progress, dither skeleton, block cursor, decoding text.
- Loading states that never flash for fast loads and never flicker for slow ones.
- Chat surfaces in the terminal language: prompt-line user messages, braille running status, framed code blocks, block caret.

## Non-goals

- Owner mascot art in the running status, loader and hero (waits for the owner's assets).
- Session tabs and the workspace sidebar (specs 0013 and workspace/0003).

## User-visible behavior

- Every loading spinner is a braille glyph (`⠋⠙⠹⠸…`) at 12 frames per second. All spinners on screen show the same frame.
- Solid state dots are square.
- While a Session runs, the transcript ends with a red braille spinner and the elapsed time.
- A user message is a left-aligned prompt line: a red `›` in the gutter and a hairline rule on the left. Actions stay below it.
- Code blocks are framed by a hairline with square corners; the language reads as the panel title `┌─ ts`.
- The composer caret is a red block where the engine supports `caret-shape`.
- Opening a Session whose history takes longer than 150ms shows three dither turns until it loads, for at least 300ms.
- With reduced motion, transitions take no time, spinners stay on their first frame and the dither does not pulse.

## Acceptance criteria

- **AC-1** — Given reduced motion, when ornament mounts, then the frame clock never requests an animation frame, spinners stay on their first frame, and ornament adds no text to its host.
- **AC-2** — Given any number of spinners on screen, then exactly one animation frame request is pending and every spinner shows the same frame.
- **AC-3** — Given a hidden document, then the frame clock holds no animation frame and resumes when the document is shown.
- **AC-4** — Given a load, when it finishes within 150ms then no loading state appears; when it takes longer then the loading state appears at 150ms and stays at least 300ms. The Chat history uses this rule with three dither turns.
- **AC-5** — Given the ornament stylesheet, then it has no gradient, blur, glow or backdrop filter, and reduced motion turns its animations off.
- **AC-6** — Given block progress and skeletons, then progress is a named progressbar with its percentage and a skeleton is one busy status whose items are decorative.
- **AC-7** — Given the theme, then the motion tokens `--squid-motion-fast` 120ms, `--squid-motion-base` 180ms and `--squid-motion-slow` 260ms exist, the upstream duration and easing variables alias them, and reduced motion sets all three to 0ms.
- **AC-8** — Given a running Session, then its status shows a decorative braille spinner and no SVG.
- **AC-9** — Given a settled shell call, then its collapsed header shows the exit code or signal as a chip, in the error tone when it failed, and no chip while it runs.
- **AC-10** — Given a pending approval, then Allow once and Reject announce Enter and Escape as shortcuts and paint the keycaps from `data-key`, outside the accessible name.
- **AC-11** — Given a turn error, subcalls and the composer trigger menus, then the error is a toned panel with a painted bracketed code, each subcall draws its own branch so the last closes the rail, and the highlighted menu row carries the signal rule with bracketed group titles.
- **AC-12** — Given context occupancy, then the composer meter is an eight-cell block gauge that lights from the left, warns at 80% and turns signal red at 95%.
- **AC-13** — Given a Session in a Workspace, then the header breadcrumb leads with the Workspace name as plain text.
- **AC-14** — Given any client loading state (image previews, attachments, sign-in, the account overlay, Usage, update checks, translation, the boot page), then its spinner is a braille glyph with no SVG ring or rotating keyframe, determinate progress is a block meter, and no stylesheet loops a smooth animation.

## Contracts

- New `ui-primitives` exports: `PixelSpinner`, `BlockProgress`, `blockCells`, `PixelSkeleton`, `BlockCursor`, `DecodeText`, `useDeferredLoading`, `useAsciiFrame`, `subscribeFrames`, `SPINNER_FRAMES`, `ASCII_FPS`, and the `PixelSkeletonVariant` type.
- `StateDot` keeps its props and `data-state` values; `ongoing` renders a `span` instead of an `svg`.
- Frames are written to a `data-frame` attribute and painted by the owner's `::before` rule, so they never enter text, selection or copy.
- No Session-log, configuration or settings change.

## Design

`ascii-frame.ts` keeps one module-level `requestAnimationFrame` loop and a listener set. Ticks are derived from absolute time (`floor(now / (1000 / 12))`), so listeners attached at different moments agree on the frame. Each attachment watches its element with an `IntersectionObserver` and leaves the clock while off screen; the loop stops when the listener set is empty or the document is hidden. Reduced motion skips attachment altogether.

`useDeferredLoading` is a component-internal timer hook: it subscribes to nothing external, as the client rules require.

Motion tokens live in `ui-theme/base.css`. The upstream `--ds-transition-duration*` and `--ds-ease-in-out` names alias them, so the existing consumers move to the new scale without edits.

## Risks and mitigations

- **Spinner shape changes in screenshots.** Snapshot suites are re-recorded with this change.
- **`caret-shape` support.** Engines without it keep a bar caret in the same color.

## Rollout

Ships as the default. Visual only: no upgrade guide is needed.

## Implementation plan

1. Motion tokens and the reduced-motion rule.
2. Frame clock and primitives with tests.
3. `StateDot`, running status, user prompt line, code panel, composer caret, history skeleton.
4. Follow-ups in this language (AC-9..AC-13): turn timeline tree, tool headers with exit chips, error panels, approval key buttons, TUI trigger menu, block context gauge and the Workspace crumb.
5. Client-wide loading audit (AC-14): the remaining SVG and ring spinners, the Usage loading line and the boot spinner move to the pixel primitives.

## Verification

| Criterion | Test | Verified |
| --- | --- | --- |
| AC-1 | `packages/client/ui-primitives/tests/pixel-motion.client.spec.tsx` | ☑ |
| AC-2 | `packages/client/ui-primitives/tests/pixel-motion.client.spec.tsx` | ☑ |
| AC-3 | `packages/client/ui-primitives/tests/pixel-motion.client.spec.tsx` | ☑ |
| AC-4 | `packages/client/ui-primitives/tests/pixel-motion.client.spec.tsx`, `packages/client/ui-chat/tests/chat-view.client.spec.tsx` | ☑ |
| AC-5 | `packages/client/ui-primitives/tests/pixel-motion.client.spec.tsx` | ☑ |
| AC-6 | `packages/client/ui-primitives/tests/pixel-motion.client.spec.tsx` | ☑ |
| AC-7 | `packages/client/ui-theme/tests/motion-tokens.client.spec.ts` | ☑ |
| AC-8 | `packages/client/ui-chat/tests/running-status.client.spec.tsx` | ☑ |
| AC-9 | `packages/client/ui-tool/tests/terminal-card.client.spec.tsx` | ☑ |
| AC-10 | `packages/client/ui-approval/tests/ui-approval.client.spec.tsx` | ☑ |
| AC-11 | `packages/client/ui-theme/tests/retro-follow-ups.client.spec.ts` | ☑ |
| AC-12 | `packages/client/ui-conversation/tests/context-meter.client.spec.tsx` | ☑ |
| AC-13 | `packages/client/ui-conversation/tests/skeleton.client.spec.tsx` | ☑ |
| AC-14 | `packages/client/ui-theme/tests/client-style-scan.client.spec.ts`, `packages/client/ui-primitives/tests/image-preview.client.spec.tsx`, `packages/client/ui-attachment/tests/message-image.client.spec.tsx`, `packages/client/web/tests/boot-page.client.spec.ts`, `packages/client/ui-settings-usage/tests/card.client.spec.tsx` | ☑ |
