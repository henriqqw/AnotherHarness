# `@squidharness/squid`

English | [中文](README.zh.md)

The `squid` command is the sole supported Node application launcher: profiles are ordered stacks of plugin-bundle patch layers under the user's own overrides. SDK and ACP are profiles, not separate public bins. The Python runtime wheel packages this same command; the SDK defaults to `sdk`, and the minimal example selects `sdk-minimal`. [`src/args.ts`](src/args.ts) owns the command grammar, and [`src/bin.ts`](src/bin.ts) loads only the selected runner. Invalid commands, options from another mode, and fatal configuration or boot failures exit nonzero.

## Entry modes

| Command | Purpose |
|---|---|
| `squid <name>` / `squid --profile <name>` | Boot the named profile under `$SQUID_HOME/profiles/<name>`. |
| `squid --profile <name> --from-default-profile <template>` | Create a new custom profile from a shipped template, then boot it. |
| `squid --profile acp` | Serve automation clients over ACP stdio until disconnect. |
| `squid --profile headless "job"` | Run one fresh persisted session, print the final answer, and exit. |
| `squid --profile sdk` | Serve SDK clients over JSON-RPC stdio until shutdown or disconnect. |
| `squid --profile sdk-minimal` | Serve SDK clients with the standalone minimal agent tree. |
| `squid web` | Boot the Web profile. |
| `squid plugin --profile <name> <pnpm args>` | Manage a profile's plugins by forwarding to pnpm in the profile directory. |

The invoking directory is the default workspace root. The `web`, `headless`, `sdk`, `sdk-minimal`, and `acp` profiles auto-initialize on first use from shipped templates. Create another profile at an unused, non-shipped name with `--from-default-profile`, or initialize a base-backed profile through `squid plugin`. The `desktop` name is reserved for the Electron-owned profile, so the CLI rejects boot and config-dump requests for it. The npm CLI also rejects its plugin-management requests; the [Desktop-installed command](../desktop/README.md#bundled-command-runtime) can manage the initialized Desktop profile using that installation’s runtime.

## App arguments

The launcher parses only its own flags and hands everything after them to the booted profile, where any injected app plugin may parse the shared immutable snapshot ([`squid-cmdline`](../../packages/boot/cmdline/README.md)). The first token the launcher does not recognize starts the app's arguments:

```sh
squid --profile web --port 8080       # --port belongs to the web app
squid --profile tui --resume <id>     # example, assuming the tui profile is installed; --resume belongs to the terminal app
squid --profile headless "run the tests"
squid --profile web --help            # the web app's flags, not the launcher's
squid --help                          # the launcher's own help
```

<a id="profiles"></a>
## Profiles

A profile directory holds a `package.json` (out-of-tree plugin dependencies plus the profile manifest `squid.profile` with its ordered `bundles` list) and a `cordis.patch.yml` (the user's own patch layer). `squid-hmr`, when enabled in YAML, watches the profile manifest and both profile and home patch files, then recomposes all layers through one serialized reload. Without HMR, changes apply on restart. Edits arriving during watcher registration use the same nonfatal reload reporting as later edits. [Plugin Manager](../../packages/boot/plugin-manager/README.md) shares package operations and the profile write lock with `squid plugin`; package updates retain disabled bundle selections. CLI package commands inherit authentication variables and terminal descriptors, including interactive build approval; service calls retain their scrubbed environment and captured diagnostics.

Installation and profile startup enforce declared SQUID peer ranges against the same runtime version shown by `squid --version`. Incompatible plugins require an explicitly acknowledged exact-version exemption. The [plugin manager's compatibility reference](../../packages/boot/plugin-manager/README.md#version-compatibility-and-exemptions) documents `version-exemptions`, `allow-version`, `revoke-version`, persistence, and risks.

The tree composes over an empty root:
- each bundle's patch in `squid.profile.bundles` order
- then the profile's `cordis.patch.yml`, then the home-level `$SQUID_HOME/cordis.patch.yml`
- then `--patch` overlays

Bundles named in `squid.profile.bundles` resolve from the squid installation first (`@squidharness/squid-base`, `@squidharness/squid-web-app`, `@squidharness/squid-headless`, `@squidharness/squid-sdk-app`, `@squidharness/squid-sdk-minimal`, `@squidharness/squid-acp-app`), then from the profile's own `node_modules`, where pnpm installs out-of-tree plugins.

Use `--dump-default-config` and `--dump-config` to inspect the composed tree without booting it. `--dump-config-schema` imports the composed tree's declared plugin schemas and prints JSON Schema for entries and patches instead of configuration values; read the [schema-dump safety and scope](reference/README.md#config-schema-dump) before inspecting untrusted plugins.

The [CLI behavior reference](reference/README.md) owns exact layer precedence, flags, shutdown behavior, deployment defaults, and source execution. The [startup and reload failure table](../../packages/boot/app-boot/README.md#startup-and-reload-failures) compares optional and required plugin failures with configuration HMR.

## Optional overlays

`config/examples/` ships opt-in overlays for [memory MCP servers](../../docs/user/guide/mcp-memory.md) and [browser and desktop use](../../docs/user/guide/browser-and-desktop.md). They are never part of a default profile; those guides own setup and safety instructions. Memory overlays name only packages the `squid` installation declares. Browser and desktop overlays name experimental packages that [default-product isolation](../../.agents/notes/implemented/process/2026-09-12-default-product-experimental-isolation.md) keeps out of the installation, so they run from a source checkout through `pnpm squid`; `verify-cordis-config` checks each overlay against the packages its launch resolves.

## Development

Production runs require built package and frontend artifacts. From the repository root, run `pnpm run build` separately, then use `pnpm squid <args...>` to run the TypeScript entry and forward every argument; the [source-execution reference](reference/README.md#source-execution) owns the module-resolution contract.

The `@squidharness/squid/profile-boot` export provides the shared profile lifecycle to the Desktop host. A resolved application profile supplies its own installation anchor for runtime package resolution while retaining the Harness home patch, proxy environment, telemetry switch, patch reload, and bounded shutdown.

Packaged installations call the same `runCli()` entry with their package-manager executable. The Desktop carrier also enables plugin operations for its initialized profile; npm launches omit these options. Installation-owned package environments apply only to plugin package operations; the invoking directory, ordinary profile selection, and agent-shell PATH retain their CLI meanings.

The [Web failure matrix](tests/profiles/web/tests/web-failure-matrix.expected.e2e.ts) runs the built CLI through startup failures and native configuration HMR with `awaitWriteFinish` enabled in `test:expected`. It verifies authenticated HTTP responses, diagnostics, recovery, process exits, and disposal without model API calls; the [startup acceptance](tests/profiles/web/tests/web-best-effort-startup.expected.e2e.ts) also covers the shipped required Web dependencies and port conflicts.
