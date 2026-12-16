# Loadable Harness plugin packages

This file is GENERATED from workspace manifests (`scripts/gen-plugin-packages.ts`) and verified fresh by `pnpm run verify-plugin-packages` (part of `doc-sync`); do not edit it by hand.

Every package below exports a Cordis plugin that a bundle patch can name in a Loader row. `Config` marks packages whose row accepts a `config` mapping; query `Config.listConfigs` through `cordis_inspect_query` (filter by `name`, then query the `entry` id) for the mounted schema. Packages under `experimental` are pre-stable.

## acp

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-acp` | yes | Automation-only Agent Client Protocol server for driving SQUID agents over JSON-RPC stdio |

## api

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-api-account-controller` | no | Expose safe account operations over authenticated Remote |
| `@squidharness/squid-api-gateway` | yes | Typert Remote Host dispatcher and Client API endpoint |
| `@squidharness/squid-api-github-connector` | yes | Host owner of the GitHub connector: signs the GitHub CLI in from Settings so the agent can commit, push, and open pull requests from chat |
| `@squidharness/squid-api-job-controller` | yes | Job Remote observation stream and the reference-counted client job-output service |
| `@squidharness/squid-api-remotes` | no | Remote BFF assembly for application-selected Host capabilities |
| `@squidharness/squid-api-session-controller` | yes | Session Remote commands, cold reads, and live control transport |
| `@squidharness/squid-api-settings-controller` | yes | Remote owner for the configuration surfaces over the settings-domain seams |
| `@squidharness/squid-api-terminal-controller` | yes | Session-owned interactive terminals with shell discovery, screen recovery and typed Remote control |
| `@squidharness/squid-api-workspace-controller` | yes | Workspace Remote commands and reconnect-safe state transport |
| `@squidharness/squid-api-workspace-files` | yes | Workspace file service and Client resource provider: bounded reads, directory listing, and live metadata over the workspaceFiles Remote namespace |

## attachment

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-attachment-local` | yes | Private content-addressed SQUID_HOME attachment storage |

## boot

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-config-editor` | no | Persist plugin configuration through profile patches and Loader reconciliation |
| `@squidharness/squid-hmr` | yes | Coordinated module and profile configuration hot reload |
| `@squidharness/squid-plugin-manager` | yes | Current-profile plugin and bundle management shared by squid CLI, Web and agent tools |

## browser-use

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-browser-use` | no | Exclusive named browser-use provider registration |

## bundle

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-acp-app` | no | The squid ACP profile bundle: automation-only JSON-RPC stdio and process lifecycle over squid-base |
| `@squidharness/squid-headless` | yes | The squid one-shot bundle: a direct core Agent/Session runner over squid-base with no Host, HTTP, or browser layer |
| `@squidharness/squid-sdk-app` | yes | The squid SDK profile bundle: stdio JSON-RPC serving and process lifecycle over squid-base |
| `@squidharness/squid-web-app` | yes | The squid browser-surface bundle: the web patch layer over squid-base plus the runtime glue plugin (frontend dist serving, web-surface prompt, bash runtime variables, URL line) |

## client

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-client-connection` | yes | Authenticated RPC transport and generation lifecycle |
| `@squidharness/squid-client-file-upload` | no | Agent-scoped browser file upload, streaming intake, and staged receipt service |
| `@squidharness/squid-client-hmr` | yes | Web client graph synchronization and rebuilt-bundle reload transport |
| `@squidharness/squid-client-locale` | no | Locale plugin: Host-backed preference, extensible language catalog, browser fallback, and typed built-in dictionaries |
| `@squidharness/squid-client-modules` | no | Client module system, dual-face: node half composes the __SQUID_BOOT__ entry graph (incremental squid.client scan, bundle route, index tap, webPlugins service); browser half is the lazy-CJS module table the vendored cordis Loader consumes as its internal seam |
| `@squidharness/squid-client-product-analytics` | yes | Desktop product event collection and authenticated Host reporting |
| `@squidharness/squid-client-resources` | no | Unified client resource model: protocol-registered providers turn URL addresses into live values, consumed through the useResource global standard hook |
| `@squidharness/squid-client-shortcuts` | yes | Application keyboard command registry and physical-key routing |
| `@squidharness/squid-client-ui-agent-preset` | no | Agent-preset surfaces: the default for later sessions, this session's seat, and the composition editor |
| `@squidharness/squid-client-ui-approval` | no | Approval composer takeover over the scoped Remote Event waterfall |
| `@squidharness/squid-client-ui-attachment` | no | Dynamic attachment presentation plugin for conversation input, message-image, and trajectory image slots |
| `@squidharness/squid-client-ui-brand-official` | no | Official SQUID brand occupants for the Web client's sidebar slots |
| `@squidharness/squid-client-ui-chat` | no | Chat Conversation target, node definitions, renderers, and details surface |
| `@squidharness/squid-client-ui-code-editor` | no | CodeMirror 6 code editor for workspace files: edit and save from the file preview with VS Code keys, conflict handling, minimap, and autocomplete |
| `@squidharness/squid-client-ui-commands` | no | Client command surface: global directory cache, '/' source, three command UI kinds, popupSelect registry |
| `@squidharness/squid-client-ui-conversation` | no | Target-neutral Conversation assembly, shell, composer, queue, and view navigation |
| `@squidharness/squid-client-ui-deliverables` | no | Changed-files card with per-file comparison tabs, delivery cards, and clickable final-response file references for Web |
| `@squidharness/squid-client-ui-directory-picker-browse` | no | In-app directory browsing surface: the workspace directory-flow owner rendering the host's listing and creation primitives |
| `@squidharness/squid-client-ui-directory-picker-native` | no | Native directory-picker surface: the renderless workspace directory-flow occupant driving the local Desktop or Host OS chooser |
| `@squidharness/squid-client-ui-goal` | no | Session goal surface: GoalBar docked above the composer, read from the goal session projection |
| `@squidharness/squid-client-ui-input-trigger` | no | Input trigger pipeline: '/' and '@' detection, candidate menu, pick routing to registered sources |
| `@squidharness/squid-client-ui-jobs` | no | Session-header background-job list with on-demand streaming record panels |
| `@squidharness/squid-client-ui-layout` | no | Shell plugin: three-column AppFrame with drag handles, ctx.layout viewing-state service (navigation + panels) |
| `@squidharness/squid-client-ui-llm-limits` | no | Model-limit controls of the squid web client: the resume-at-reset mode and the fallback model chain on the Models page, the resume action on a failed turn, and the fallback chip below the composer |
| `@squidharness/squid-client-ui-message-feedback` | no | The Web feedback surface: per-message Like/Dislike in the assistant-message action strip and the feedback dialog behind both ratings and /feedback, backed by the messageFeedback and sessionFeedback Host Remotes |
| `@squidharness/squid-client-ui-model-selection` | no | Model selection over the shared model catalog, Session projection, and session.selectModel |
| `@squidharness/squid-client-ui-open-in-app` | no | Web "Open In..." controls: the Session-header split button opening the workspace directory in an installed application, and the document preview's default-application controls for one file |
| `@squidharness/squid-client-ui-permission-presets` | no | Permission surfaces: a new-session default in General settings and a current-session /permission popup over the permissions projection |
| `@squidharness/squid-client-ui-plan` | no | Plan mode controls, persistent transcript plan cards, and sidebar Markdown previews |
| `@squidharness/squid-client-ui-plugin-manager` | yes | Plugin management for the squid web client: the sidebar Plugins panel installs, enables, disables, retries, and composes installed plugin packages |
| `@squidharness/squid-client-ui-reference` | no | Unified Web @file and @session reference source |
| `@squidharness/squid-client-ui-renderer` | no | Browser UI renderer: React slot bindings, ctx.uiRenderer, and the assembled application root |
| `@squidharness/squid-client-ui-schedule` | no | Host task management page and Session reminder catalog |
| `@squidharness/squid-client-ui-session` | no | Session Controller adapter for React and session-scoped slots |
| `@squidharness/squid-client-ui-settings` | no | Settings domain base plugin: shared configuration forms and the canonical settings slot-type contract |
| `@squidharness/squid-client-ui-settings-account` | yes | Manage DeepSeek login and open Platform billing pages |
| `@squidharness/squid-client-ui-settings-agent-loop` | no | Settings page of the agent loop on the squid web client's Plugins page: the parallel tool-call cap of the agent-loop namespace |
| `@squidharness/squid-client-ui-settings-connectors` | no | Connectors section of the squid web client's Settings: connects GitHub through the GitHub CLI so the agent can commit, push, and open pull requests from chat |
| `@squidharness/squid-client-ui-settings-general` | no | Settings ownerless-copy and product onboarding plugin: the General section, shell trigger/header chrome content, settings dictionaries, and the versioned welcome notice |
| `@squidharness/squid-client-ui-settings-models` | yes | Models settings and shared product-onboarding dialogs over existing settings and credential joins |
| `@squidharness/squid-client-ui-settings-plugin-inventory` | no | Read-only Cordis Loader inventory tab in Web Plugins settings |
| `@squidharness/squid-client-ui-settings-plugins` | no | Built-in plugins settings section for the squid web client: the Settings navigation entry and the tab chrome feature-owned tabs register into |
| `@squidharness/squid-client-ui-settings-session-log` | no | General settings control for Session-log upload with DeepSeek API requests |
| `@squidharness/squid-client-ui-settings-shell` | no | Settings page of the shell executor on the squid web client's Plugins page: the command timeout and the per-stream output cap of the shell namespace |
| `@squidharness/squid-client-ui-settings-skills` | no | Skills settings section: installed skills, sources the user adds, and the review before each install |
| `@squidharness/squid-client-ui-settings-subagent` | no | Settings page of Subagent delegation on the squid web client's Plugins page: recursion depth, parallel capacity, and the models agents may choose for subagents |
| `@squidharness/squid-client-ui-settings-usage` | no | Usage section of the squid web client's Settings: local token totals, heatmap, streaks, and per-model efficiency from the Host usage Remote |
| `@squidharness/squid-client-ui-settings-web-search` | no | Settings page of the DeepSeek web-search provider on the squid web client's Plugins page: its API key, endpoint, and per-request search budget |
| `@squidharness/squid-client-ui-shortcuts` | no | Keyboard shortcut reference, recording, and local preference editing |
| `@squidharness/squid-client-ui-sidebar` | no | Sidebar plugin: session multi-level tree, search, grouping, state dots |
| `@squidharness/squid-client-ui-sidebar-browser` | no | Sandboxed Web browser tabs for the right Sidebar |
| `@squidharness/squid-client-ui-sidebar-documentpreview` | yes | Extensible Sidebar previews for Office documents, spreadsheets, Markdown, code, images, PDF, HTML, and plain text |
| `@squidharness/squid-client-ui-sidebar-files` | no | Workspace file tree tab type for the right Sidebar: lazy directory listing over the workspaceFiles Remote namespace, opening files into the Sidebar |
| `@squidharness/squid-client-ui-sidebar-right` | no | Right Sidebar: the docking surface's session-bound state, its panel and header expand control, and the navigation service over it |
| `@squidharness/squid-client-ui-sidebar-terminal` | no | Interactive shell tabs for the right Sidebar |
| `@squidharness/squid-client-ui-skill` | no | Web skill references and the dedicated skill tool row |
| `@squidharness/squid-client-ui-subagent` | no | Subagent conversation catalog, continuation routing UI, and '@' reference source |
| `@squidharness/squid-client-ui-theme` | yes | Theme plugin: Host bootstrap for the pre-plugin palette; DOM-free ThemeRuntime for light/dark/system state; --dsw-* token styles and Appearance settings row |
| `@squidharness/squid-client-ui-tool` | no | Client Tool call-tree renderer and keyed per-tool presentation slot |
| `@squidharness/squid-client-ui-trajectory` | no | Trajectory event ledger with an interactive timing overview: pure-consumer plugin registering into the conversation ViewMap (no service) |
| `@squidharness/squid-client-ui-user-questions` | no | Web ask_user_question composer takeover and plan-review presentation UI |
| `@squidharness/squid-client-ui-workflow-run` | no | Durable workflow-run Conversation Node and nested member disclosure for squid web |
| `@squidharness/squid-client-ui-workspace` | no | Workspace picker plugin: one WorkspacePicker registered into the sidebar and empty-state workspace slots |

## compaction

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-command-compact` | no | Human-facing slash command for explicit session compaction |
| `@squidharness/squid-compaction-basic` | yes | Token-meter-driven compaction policy and LLM summarization backend for the SQUID |
| `@squidharness/squid-compaction-image-offload` | no | Durable image offload for image-capable routes: replace over-budget request images with placeholders and retry |
| `@squidharness/squid-compaction-tool-result-pruner` | yes | Replay-safe model-free head/middle/tail pruning for tool-result surface nodes |

## computer-use

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-computer-use` | no | Exclusive named computer-use provider registration |

## context

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-agent-instructions` | yes | Workspace context loader for AGENTS.md/CLAUDE.md instruction files |
| `@squidharness/squid-file-reference-local` | yes | Local-filesystem ctx.fileReferences provider with bounded fuzzy indexes |
| `@squidharness/squid-session-reference` | yes | Cross-session snapshot references and durable untrusted model context (ctx.sessionReferenceResolver) |
| `@squidharness/squid-time-context` | yes | Durable per-step context with the current time and elapsed time |
| `@squidharness/squid-tmux-context` | yes | Opt-in durable per-step context with this agent's tmux pane and window location |

## core

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-agent` | no | Agent interface, registry, initiator scope, and event vocabulary for the SQUID |
| `@squidharness/squid-agent-default-model` | yes | Default model selection shared by Agent entry points |
| `@squidharness/squid-agent-loop` | yes | The concrete agent loop plugin for the SQUID |
| `@squidharness/squid-agent-tool-presentation` | yes | Agent-plane presentation selector: composes one agent's tools as PTC mode or native tool calls |
| `@squidharness/squid-session` | no | Event-sourced session store for the SQUID |
| `@squidharness/squid-system-prompt` | yes | System prompt assembly registry for the SQUID |
| `@squidharness/squid-tools` | yes | Tool registry and execution pipeline for the SQUID |

## credentials

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-authorization` | no | Authorization seam (ctx.authorization): plugin-owned flows that obtain a credential through a conversation with the human |
| `@squidharness/squid-credentials-local` | yes | File-backed credentials provider ($SQUID_HOME/.env under the live process environment) for the SQUID |
| `@squidharness/squid-deepseek-account-platform` | yes | Authorize DeepSeek accounts through browser PKCE |

## deliverables

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-tool-present` | yes | Explicit workspace file delivery declarations for the SQUID |
| `@squidharness/squid-workspace-changes` | yes | Per-turn workspace file changes recorded from git working-tree snapshots and whole-file captures, with per-file comparisons, for the SQUID |

## document

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-office-to-pdf` | yes | Shared Office-to-PDF conversion with bounded queues and caching |

## experimental

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-experimental-agent-team` | yes | Implicit-root Agent Teams roster, direct peer messaging, and shared task DAG |
| `@squidharness/squid-experimental-api-speech-to-text` | yes | Authenticated experimental speech transcription for browser clients |
| `@squidharness/squid-experimental-auto-review` | no | Per-tool LLM authorization review for the SQUID Auto permission preset |
| `@squidharness/squid-experimental-browser-use-chrome-devtools-mcp` | yes | Experimental per-Session Chromium browser tools through chrome-devtools-mcp |
| `@squidharness/squid-experimental-browser-use-playwright-mcp` | yes | Experimental per-Session Chromium browser tools through @playwright/mcp |
| `@squidharness/squid-experimental-browser-use-stagehand-native` | yes | Experimental Stagehand browser tools with separately configured native models |
| `@squidharness/squid-experimental-claude-code-mods` | yes | Experimental bridge: load Claude Code mods (hooks modules) and run their hook chains on SQUID extension points |
| `@squidharness/squid-experimental-client-ui-agent-team` | no | Web Agent Teams roster, task board, and teammate navigation |
| `@squidharness/squid-experimental-client-ui-claude-code-mods` | no | Web band above the prompt for Claude Code mods: draws each session's mod tree and sends button presses back to the bridge |
| `@squidharness/squid-experimental-client-ui-cot-translation` | yes | Optional machine translation of expanded reasoning, preserving original Session text |
| `@squidharness/squid-experimental-client-ui-voice-input` | no | Record speech and insert editable text into the conversation draft |
| `@squidharness/squid-experimental-computer-use-cua-driver-mcp` | yes | Experimental computer use through an installed Cua Driver MCP executable |
| `@squidharness/squid-experimental-computer-use-cua-driver-native` | no | Experimental computer-use provider embedding the Cua Driver native npm SDK |
| `@squidharness/squid-experimental-inspector` | yes | Experimental cross-realm CDP hub for Host debugging and Client Runtime inspection |
| `@squidharness/squid-experimental-ptc-runtime-python` | yes | CPython subprocess implementation of the SQUID PTC execution seam |
| `@squidharness/squid-experimental-session-inspector` | no | Experimental virtualized Session log and live Chat group/node inspectors |
| `@squidharness/squid-experimental-speech-to-text` | yes | Experimental speech recognition with independently selectable providers |
| `@squidharness/squid-experimental-speech-to-text-sensevoice` | yes | Local SenseVoice ONNX transcription with a managed sherpa-onnx process |
| `@squidharness/squid-experimental-tool-agent-team` | yes | Scoped model-facing Agent Teams tools over ctx.agentTeams |
| `@squidharness/squid-experimental-tool-worktree` | no | Model tool that creates and enters a new Git worktree |
| `@squidharness/squid-experimental-translator` | yes | Machine translation with reusable Session results |
| `@squidharness/squid-experimental-worktree` | yes | Creates a named Git worktree and changes the calling Session working directory |
| `@squidharness/squid-hooks-claude-code` | yes | Bridge plugin: run a Claude Code hooks.json / settings hook config on the SQUID interception seams |
| `@squidharness/squid-hooks-codex` | yes | Bridge plugin: run a Codex hooks.json hook config on the SQUID interception seams |
| `@squidharness/squid-session-title-all-prompts-llm` | yes | All-user-messages LLM provider plugin for SQUID session titles |
| `@squidharness/squid-skill-badge` | no | Bundled squid badge skill provider for SQUID |
| `@squidharness/squid-tool-ralph` | yes | Model-facing fresh-agent Ralph loop over the workflow and subagent seams |
| `@squidharness/squid-tool-session-query` | yes | Workspace-authorized model-facing session history search, trace, and event read tools |
| `@squidharness/squid-tool-terminal` | yes | Six model-facing persistent PTY tools with owner isolation and generic background-job integration |
| `@squidharness/squid-webhook` | no | Fire-and-forget webhook rule runtime that creates Workspace-backed SQUID Sessions |
| `@squidharness/squid-webhook-github` | yes | Signed GitHub HTTP webhook adapter for the SQUID webhook runtime |

## extensions

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-client-ui-cordis` | no | Cordis dynamic-plugin definition card: the keyed cordis_define tool row with its run/stop switch |
| `@squidharness/squid-cordis-client-runner` | no | Browser half of dynamic dual-half plugin packages: event subscription, closure evaluation, guard facade, and loader entries |
| `@squidharness/squid-cordis-host-runner` | yes | Dynamic package definition registry, host-half sandbox lifecycle, and invoke handler table for model-mounted dual-half packages |
| `@squidharness/squid-tool-cordis` | no | Read-only runtime API inspection for Harness plugin development |

## feedback

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-command-feedback` | no | Log-only session feedback: the record event, the sessionFeedback Host Remote, and the human-facing slash command |
| `@squidharness/squid-message-feedback` | yes | Canonical Session-log ratings and notes for finalized assistant messages |

## fs

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-fs-local` | yes | Local-filesystem implementation of the SQUID filesystem seam (ctx.fs) |
| `@squidharness/squid-fs-observation-policy` | no | File-context policy plugin for the SQUID — observed-state, read-before-edit, and version-guarded write/edit added over the ctx.fs provider seam through the fs/* event gate (no service API) |
| `@squidharness/squid-fs-sandbox` | yes | Sandbox-enforcing implementation of the SQUID filesystem seam: fences write/edit by the per-call sandbox mode (read-only denies mutation, workspace-write contains it to the workspace + temp roots) while reads pass through |
| `@squidharness/squid-tool-fs` | yes | Model-facing filesystem tools (read, write, edit) over the SQUID filesystem seam (ctx.fs) |
| `@squidharness/squid-tool-fs-search` | yes | Model-facing filesystem discovery tools (glob, grep) backed by the packaged ripgrep binary (@vscode/ripgrep) |
| `@squidharness/squid-tool-str-replace-editor` | yes | Model-facing view, create, literal replace, and line insert tool over the Harness filesystem service |

## goal

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-command-goal` | no | Human-facing slash command for persisted same-session goals |
| `@squidharness/squid-goal` | yes | Event-sourced same-session goal state and lifecycle service for the SQUID |
| `@squidharness/squid-goal-round-driver` | no | Race-fenced same-session goal-round driver |
| `@squidharness/squid-tool-goal` | yes | Model-facing same-session goal tools with execution-time authority checks |

## guard

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-repeat-tool-reminder` | yes | Repeat-tool-call guard plugin: advisory reminders when an agent loops on identical tool calls |
| `@squidharness/squid-tool-call-timeout-policy` | no | Tool-call timeout policy: a tools/execute wrapper that arms a per-tool deadline on exec.signal and returns TOOL_TIMEOUT when it wins |

## host

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-host-directory-picker-auto` | no | Adaptive chooser of the directory-picker seam: resolves the host situation at boot and mounts the native or browse backend for the SQUID web GUI host |
| `@squidharness/squid-host-directory-picker-browse` | yes | In-app browsing backend of the directory-picker seam (listing/creation primitives over the host filesystem) |
| `@squidharness/squid-host-directory-picker-native` | no | Native-OS-chooser backend of the directory-picker seam for the SQUID web GUI host |
| `@squidharness/squid-host-frontend-static` | yes | SPA dist server for the Web shell: owns the webserver fallback seat, serving explicit index entries and static assets with traversal rejection and 404 misses |
| `@squidharness/squid-host-open-in-app` | yes | Host half of open-in-app: resolved application catalog, icons, and the launch endpoint as three webServer routes |
| `@squidharness/squid-host-plugin-inventory` | no | Read-only Remote projection of current Cordis Loader plugin state |
| `@squidharness/squid-host-product-telemetry-otel` | yes | Explicit product usage events exported through OpenTelemetry HTTP logs |
| `@squidharness/squid-host-webserver` | yes | Web route-registration plugin: HTTP and upgrade routes, index transform taps, and static dist fallback; knows no harness concepts |

## interaction

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-commands` | no | Plugin-owned human command registry for SQUID UIs |
| `@squidharness/squid-permission-presets` | yes | User-facing permission presets (ctx.permissionPresets) for the SQUID: one product-level Permissions select bundling the sandbox-mode and approval-policy knobs, written through to their own session events |
| `@squidharness/squid-tool-ask-user` | yes | Model-facing ask_user_question tool over the ctx.userQuestions seam |
| `@squidharness/squid-user-approval` | yes | User-approval seam (ctx.approval) for the SQUID: one-shot permission decisions dispatched to composed answerers over the approval/request waterfall, fail-closed by default |
| `@squidharness/squid-user-questions` | no | Abstract user-questions seam (ctx.userQuestions) for asking the human during agent runs |

## jobs

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-jobs-local` | yes | Process-local implementation of the SQUID background job registry seam |
| `@squidharness/squid-tool-jobs` | yes | Model-facing background job control tools (job_output, job_list, job_kill) over the ctx.jobs registry |

## llm

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-deepseek-llm-api-extensions` | no | Additive request-field registry for the official DeepSeek LLM API adapter |
| `@squidharness/squid-llm` | no | Provider-neutral LLM service interface for the SQUID |
| `@squidharness/squid-llm-deepseek-account` | yes | DeepSeek account provider authentication and discovery |
| `@squidharness/squid-llm-deepseek-api-key` | yes | DeepSeek api-key provider authentication and discovery |
| `@squidharness/squid-llm-fallback` | yes | User-configured model fallback across exact provider/model routes for the SQUID |
| `@squidharness/squid-llm-health` | yes | Explicit, token-free provider health checks and site-icon fetches behind the providerHealth Remote namespace |
| `@squidharness/squid-llm-limit-resume` | yes | Resume a conversation at the provider-reported reset time after a rate-limit or quota failure, through the Host schedule |
| `@squidharness/squid-llm-pi-ai` | yes | pi-ai-backed DeepSeek adapter for the SQUID LLM seam (design-verification twin of squid-llm-deepseek) |
| `@squidharness/squid-llm-retry` | yes | Provider-routed LLM request retry policy for the SQUID |
| `@squidharness/squid-llm-vision-bridge` | yes | Image descriptions from an image-capable model route for text-only models |
| `@squidharness/squid-plugin-package-inventory-deepseek` | yes | Active Loader-backed plugin package inventory for official DeepSeek LLM API requests |
| `@squidharness/squid-token-meter` | yes | Replay-aware token measurement service (ctx.tokenMeter) for the SQUID |

## lsp

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-lsp` | no | Abstract LSP capability seam (ctx.lsp) for the SQUID — language-server provider registry keyed by branded id and extension mapping, order-independent per-query selection, normalized definition/references/implementation/hover requests and results, and the LspError taxonomy |
| `@squidharness/squid-lsp-stdio` | yes | Generic stdio language-server provider for the SQUID LSP capability seam (ctx.lsp) — spawns configured servers, translates JSON-RPC, and serves transient-open goToDefinition/findReferences/goToImplementation/hover queries in the host filesystem namespace |
| `@squidharness/squid-tool-lsp` | yes | Model-facing lsp tool over the SQUID LSP capability seam (ctx.lsp) — one read-only tool with goToDefinition/findReferences/goToImplementation/hover operations, one-based UTF-16 cursor coordinates, bounded location rendering, and hover normalization |

## mcp

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-mcp-client` | yes | MCP client bridge: connects to MCP servers and registers their tools on ctx.tools |
| `@squidharness/squid-mcp-resources` | no | Scoped MCP resource discovery and reading through shared model tools |

## plan

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-plan-mode` | yes | Logged per-agent plan mode with deployment guidance, a direct slash command, and a user-reviewed exit |

## preset

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-agent-preset` | yes | Declare an Agent capability composition in Cordis YAML |
| `@squidharness/squid-agent-preset-registry` | yes | Declarative Agent preset registry and profile-backed editing |
| `@squidharness/squid-persona` | yes | Composition-authored deployment persona section for the SQUID |

## ptc-runtime

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-ptc-runtime-node` | yes | Sandboxed Node process implementation of the SQUID PTC execution capability |

## sandbox

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-sandbox-local` | yes | Local process-sandbox backends for the SQUID sandbox seam: bwrap, the npm-distributed landlock-run launcher, macOS Seatbelt, or the Windows ACL restricted-token runner — functionally probed, fail-closed |
| `@squidharness/squid-sandbox-policy` | yes | Per-call sandbox policy resolver and current model context: deployment fallbacks plus each session's mode and workspace root, shared by every enforcing capability family |

## schedule

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-schedule` | yes | Host-wide durable reminders with shared management and original-Session delivery |
| `@squidharness/squid-tool-schedule` | no | Model-facing reminder management tools (schedule_create, schedule_list, schedule_update, schedule_delete) over the Host ctx.schedule service |

## sdk

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-sdk-jsonrpc-server` | yes | Stdio JSON-RPC server plugin for out-of-process SQUID SDK clients |

## session

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-session-checkpoint-policy` | no | Semantic session durability checkpoints before model requests and tool side effects |
| `@squidharness/squid-session-log-deepseek` | yes | Incremental lossless session-log request extension for the official DeepSeek LLM API |
| `@squidharness/squid-session-persistence-jsonl` | yes | JSONL durable session persistence backend for the SQUID |
| `@squidharness/squid-session-projection` | no | Session-projection seam: the merge-extensible projection type table, the provider contract, and the ctx.sessionProjections registry serving whole current values of log-derived per-session state |
| `@squidharness/squid-session-projection-cache` | yes | Persisted projection cache (ctx.sessionProjectionCache): durable per-session checkpoint records on the session_projcache storage domain (per-record layout), throttled write-behind, and the cached listing read |
| `@squidharness/squid-session-stats` | no | Whole-log conversation counts and wall times projection (sessionStats) for the SQUID |
| `@squidharness/squid-session-telemetry-otel` | yes | Feedback-authorized Session logs over byte-bounded OpenTelemetry HTTP requests |
| `@squidharness/squid-session-title` | yes | Log-backed session title service and provider registry for the SQUID |
| `@squidharness/squid-session-title-first-prompt-llm` | yes | First-message LLM provider plugin for SQUID session titles |
| `@squidharness/squid-session-turn-outline` | no | Whole-log turn outline projection (turnOutline) for the SQUID |
| `@squidharness/squid-session-usage` | yes | Local usage dashboard service: host-only usageLedger projection and the usage Remote namespace for the SQUID |
| `@squidharness/squid-tool-working-directory` | no | Read and change the active Session working directory |
| `@squidharness/squid-working-directory` | yes | Session working directories with durable changes and model context |

## session-query

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-session-log-export` | yes | Web Session-log export command and shared download dialog |
| `@squidharness/squid-session-query-sqlite` | yes | Concrete ctx.sessionQuery backend with SQLite FTS5 search |

## settings

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-settings` | no | Abstract user-settings seam (ctx.settings) for the SQUID |

## shell

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-bash-local` | yes | Local-subprocess implementation of the SQUID bash executor seam |
| `@squidharness/squid-bash-sandbox` | yes | Sandbox-consuming implementation of the SQUID bash executor seam (confines every command via ctx.sandbox, reports denial/enforcement result facts) |
| `@squidharness/squid-pwsh-local` | yes | Local PowerShell implementation of the SQUID bash executor seam |
| `@squidharness/squid-pwsh-sandbox` | yes | Sandbox-consuming implementation of the SQUID PowerShell executor seam (confines every command via ctx.sandbox, reports denial/enforcement result facts) |
| `@squidharness/squid-shell-env` | yes | Tool-independent managed SQUID_* shell environment registry |
| `@squidharness/squid-tool-bash` | yes | Model-facing bash tool with optional generic background-job and sandbox-escalation support |
| `@squidharness/squid-tool-bash-persistent` | yes | Model-facing owner-scoped persistent Bash tool backed by the Harness PTY service |
| `@squidharness/squid-tool-pwsh` | yes | Model-facing pwsh tool over the bash executor seam |
| `@squidharness/squid-tool-pwsh-persistent` | yes | Model-facing owner-scoped persistent PowerShell tool backed by the Harness PTY service |

## skill

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-skill` | yes | Agent skill provider registry for the SQUID |
| `@squidharness/squid-skill-catalog` | yes | Skill sources the user adds, reviewed installs, and the installed-skill ledger for the SQUID |
| `@squidharness/squid-skill-filesystem` | yes | Local filesystem skill provider for the SQUID |
| `@squidharness/squid-skill-office` | yes | Bundled Word, PowerPoint, and Excel workflows and structural checks |
| `@squidharness/squid-tool-skill` | yes | Model-facing skill loading tool for the SQUID |
| `@squidharness/squid-tool-workspace-dependencies` | yes | The load_workspace_dependencies tool: absolute paths into a bundled Python, Node.js, and pnpm payload |

## spill

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-spill-local` | yes | Local-filesystem implementation of the SQUID spill storage seam (private session-scoped files) |
| `@squidharness/squid-spill-policy` | yes | Token-budgeted tool-result retention with recoverable text and image paths |

## ssh

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-fs-ssh` | no | Filesystem provider over the shared POSIX SSH helper |
| `@squidharness/squid-sandbox-ssh` | no | Remote POSIX sandbox argv provider over the shared SSH helper |
| `@squidharness/squid-ssh` | yes | Shared OpenSSH connection and versioned POSIX remote helper |
| `@squidharness/squid-subprocess-ssh` | no | Subprocess and terminal provider over the shared POSIX SSH helper |

## storage

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-storage` | no | Storage hub (ctx.storage): named backend registry plus mounted data-form facilities for the SQUID |
| `@squidharness/squid-storage-domain` | yes | Domain data form (ctx.storage.domain): schema-validated, event-emitting KV domains over storage backends for the SQUID |
| `@squidharness/squid-storage-json` | yes | JSON file KV storage backend for the SQUID storage hub |
| `@squidharness/squid-storage-sqlite` | yes | SQLite storage backend (kv facet) for the SQUID storage hub |

## subagent

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-subagent` | yes | Abstract subagent seam (ctx.subagents): named-provider registry for delegating to child agents |
| `@squidharness/squid-subagent-acp` | yes | Out-of-process ACP subagent backend: drives a child agent in a spawned subprocess over the Agent Client Protocol |
| `@squidharness/squid-subagent-claude-code` | yes | One-shot Claude Code subagent provider over the official Agent SDK |
| `@squidharness/squid-subagent-codex` | yes | One-shot Codex subagent provider over the official app-server protocol |
| `@squidharness/squid-subagent-fork-in-process` | yes | In-process fork subagent backend: runs a child agent seeded with a prefix of the parent's log |
| `@squidharness/squid-subagent-spawn-in-process` | yes | In-process spawn subagent backend: runs a fresh child agent on ctx.agents |
| `@squidharness/squid-subagent-squid-sdk` | yes | Out-of-process SDK subagent backend: drives a child SQUID runtime subprocess over stdio JSON-RPC through the TypeScript SDK client |
| `@squidharness/squid-tool-subagent` | yes | Model-facing subagent delegation tool over the ctx.subagents seam |
| `@squidharness/squid-tool-subagent-control` | no | Globally named send_message, interrupt_agent, and list_agents tools over ctx.subagents continuations |

## subprocess

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-subprocess-local` | no | Local-subprocess implementation of the SQUID subprocess seam |

## telemetry

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-otel` | no | Cordis service for independent ordinary-event and byte-bounded Session-log OTLP channels |

## terminal

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-terminal` | no | Persistent PTY session seam for the SQUID — owner-scoped ids, backend registry, interactive sends, reads, signals, and awaited cleanup |
| `@squidharness/squid-terminal-bash` | yes | Persistent shell PTY backend over the SQUID subprocess terminal primitive |

## test-support

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-llm-replay` | yes | Replay LLM plugin: short-circuits llm/stream with model chunks reconstructed from a recorded session JSONL (keyless snapshot tests) |

## todo

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-tool-todo` | yes | Model-facing todo_write tool over the SQUID event-sourced session log |

## typert

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-typert-loader` | yes | Loader integration for generated Typert package contributions |

## web

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-tool-web` | yes | Model-facing web tools (web_search, web_fetch) over the SQUID web capability seam (ctx.web) |
| `@squidharness/squid-web` | yes | Abstract web access capability seam (ctx.web) for the SQUID — search/fetch provider registry, registration-order-independent selection, request/result vocabulary, and the WebError taxonomy |
| `@squidharness/squid-web-fetch-http` | yes | Anonymous public HTTP(S) fetch provider for the SQUID web capability seam (ctx.web) |
| `@squidharness/squid-web-search-deepseek` | yes | DeepSeek-backed search provider (native web_search via the Anthropic-compatible API) for the SQUID web capability seam (ctx.web) |
| `@squidharness/squid-web-search-exa` | yes | Exa-backed search provider for the SQUID web capability seam (ctx.web) |
| `@squidharness/squid-web-search-perplexity` | yes | Perplexity-backed search provider for the SQUID web capability seam (ctx.web) |
| `@squidharness/squid-web-search-searxng` | yes | SearXNG-backed search provider for the SQUID web capability seam (ctx.web) — self-hosted, no API key required |

## workflow

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-tool-workflow` | yes | Model-facing workflow tool: run a JavaScript orchestration script over ctx.workflowEngine |
| `@squidharness/squid-workflow-ptc` | yes | Workflow orchestration in the shared sandboxed Node PTC runtime |

## workspace

| Package | Config | Description |
|---|---|---|
| `@squidharness/squid-workspace` | no | Workspace entity registry (ctx.workspaceRegistry): durable workspace records with validated session attachment over the domain data form for the SQUID |
