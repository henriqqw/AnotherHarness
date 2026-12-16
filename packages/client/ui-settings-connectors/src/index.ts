/**
 * Connectors section, node half. The empty apply exists so the plugin appears
 * in the host cordis.yml / Loader; the browser half owns the section through
 * exports["./client"], discovered from the package.json squid.client
 * declaration. The `githubConnector` Remote namespace it reads is served by
 * `@squidharness/squid-api-github-connector`, so this package serves nothing itself.
 */

/** Host plugin body — no host-side behavior for this surface plugin. */
export function apply(): void {}
