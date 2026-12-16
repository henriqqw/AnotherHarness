# Images, browser use, and desktop use

English | [中文](browser-and-desktop.zh.md)

This guide covers how agents read your images, operate a web browser, and observe and operate desktop windows. Images work with no setup; browser use and desktop use are **default-off** and you turn each one on with an overlay. Their providers are experimental packages that the `squid` installation does not include, so start these overlays from the root of a source checkout with `pnpm squid`, which loads the providers from the checkout's packages.

## Images

Attach PNG, JPG, WebP, or GIF images in the composer. SQUID stores them on your machine and shows them again in history.

- An image-capable model, such as DeepSeek-V4.1-Flash, receives the image itself.
- A text-only model, such as DeepSeek-V4-Pro, receives a description written by the [vision bridge](../../../packages/llm/llm-vision-bridge/README.md). The shipped composition uses DeepSeek-V4.1-Flash for descriptions; set the bridge's `provider` and `model` to any image-capable route you configured on the [Models page](providers.md), including OpenAI-compatible gateways.

The same rule applies when the agent opens an image file itself with the `read_image` tool, for example a screenshot in the workspace: an image-capable model receives the image, and a text-only model receives the vision bridge's description. A model added on the Models page without an image input declaration counts as text-only.

To change the description model for one profile, add this patch to `$SQUID_HOME/profiles/<name>/cordis.patch.yml`:

```yaml
- id: llm-vision-bridge
  config:
    provider: <your-route>
    model: <image-capable-model>
```

## Browser use

The agent drives Chromium through [Playwright MCP](../../../packages/experimental/browser-use-playwright-mcp/README.md). Each Session gets its own headless browser that closes with the Session.

1. Install Chromium for the pinned Playwright release, from the repository root:

   ```sh
   cd packages/experimental/browser-use-playwright-mcp
   node -e "const {dirname,join}=require('node:path');const core=dirname(require.resolve('playwright-core/package.json',{paths:[require.resolve('@playwright/mcp/package.json')]}));require('node:child_process').execFileSync(process.execPath,[join(core,'cli.js'),'install','chromium'],{stdio:'inherit'})"
   cd -
   ```

   On Linux and WSL, Chromium also needs its system libraries (for example `libnspr4` and `libnss3`). Install them once with Playwright's dependency installer, which asks for your password:

   ```sh
   sudo "$(command -v node)" "$(node -e "const {dirname,join}=require('node:path');const core=dirname(require.resolve('playwright-core/package.json',{paths:[require.resolve('@playwright/mcp/package.json')]}));console.log(join(core,'cli.js'))")" install-deps chromium
   ```

2. Start SQUID with the overlay:

   ```sh
   pnpm squid web --patch "$PWD/apps/cli/config/examples/browser-use/playwright.cordis.yml"
   ```

To operate a Chrome you already use, with its tabs and sign-ins, start Chrome with `--remote-debugging-port=9222` and use `playwright-attach.cordis.yml` instead. SQUID reuses that browser and never closes it.

## Desktop use

The agent observes and operates windows through the native [Cua Driver](../../../packages/experimental/computer-use-cua-driver-native/README.md) runtime, which ships binaries for macOS, Linux, and Windows.

```sh
pnpm squid web --patch "$PWD/apps/cli/config/examples/desktop-use/cua-driver-native.cordis.yml"
```

SQUID controls the desktop of the machine and login session it runs in:

- **Windows applications** require running SQUID directly on Windows, not inside WSL.
- **Under WSL**, the agent reaches only the WSLg Linux desktop.
- **macOS** asks you to grant Screen Recording and Accessibility permissions to the application that launches SQUID.

Screenshots reach the model when the selected model accepts images; with a text-only model, choose an image-capable model for desktop tasks.

## Keep a choice across runs

`--patch` applies for one run. To keep an overlay, merge its `insert` patch into `$SQUID_HOME/profiles/<name>/cordis.patch.yml` of a profile you start with `pnpm squid`. The home-level `$SQUID_HOME/cordis.patch.yml` also applies to launches from an installation, such as Desktop, which cannot load these packages.

## Safety

Browser and desktop tools act with your accounts and on your files. Keep tool approval on, review what the agent is about to do, and prefer a separate browser profile for automation.
