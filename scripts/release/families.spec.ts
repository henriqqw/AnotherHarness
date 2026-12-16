/** Release family discovery, publish order, tag naming, and the bump judgements. */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { officialClientBuildEnvironment, writeClientBuildRecord } from '../client-build-environment.ts'
import { ON_DEMAND_BUNDLES } from '../../packages/boot/app-boot/src/official-bundles.ts'
import { releaseFamily, type ReleaseMember } from './families.ts'
import { compareVersions, nextVendorVersion, planShared, reachesPayload } from './bump.ts'

/**
 * A release member standing in for a manifest on disk.
 * @param directory - repository-relative package directory.
 * @param name - package name.
 * @param manifest - manifest fields the subject reads.
 * @returns The member.
 */
function member(directory: string, name: string, manifest: Record<string, unknown> = {}): ReleaseMember {
  return { directory, name, version: '0.0.1', manifest }
}

const roots: string[] = []

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
}

function buildFixture(environment: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'squid-release-build-'))
  roots.push(root)
  write(join(root, 'package.json'), `${JSON.stringify({ version: environment.SQUID_CLIENT_VERSION ?? '0.0.1' })}\n`)
  write(join(root, 'apps/web/dist/index.html'), '<main></main>')
  write(join(root, 'packages/client/example/lib/client.js'), 'module.exports = {}\n')
  writeClientBuildRecord(root, environment)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

describe('release families', () => {
  it('publishes all current experimental packages', () => {
    const members = releaseFamily('squid').members(resolve(import.meta.dirname, '../..'))

    expect(members
      .filter(member => member.directory.startsWith('packages/experimental/'))
      .map(member => member.name)).toEqual([
      '@squidharness/squid-experimental-agent-team-profile',
      '@squidharness/squid-experimental-agent-team',
      '@squidharness/squid-experimental-api-speech-to-text',
      '@squidharness/squid-experimental-auto-review',
      '@squidharness/squid-experimental-badge-skill-bundle',
      '@squidharness/squid-experimental-browser-use-chrome-devtools-mcp',
      '@squidharness/squid-experimental-browser-use-playwright-mcp',
      '@squidharness/squid-experimental-browser-use-runtime',
      '@squidharness/squid-experimental-browser-use-stagehand-native',
      '@squidharness/squid-experimental-claude-code-mods',
      '@squidharness/squid-experimental-client-ui-agent-team',
      '@squidharness/squid-experimental-client-ui-claude-code-mods',
      '@squidharness/squid-experimental-client-ui-cot-translation',
      '@squidharness/squid-experimental-client-ui-voice-input',
      '@squidharness/squid-experimental-computer-use-cua-driver-mcp',
      '@squidharness/squid-experimental-computer-use-cua-driver-native',
      '@squidharness/squid-experimental-cot-translation-bundle',
      '@squidharness/squid-hook-protocol',
      '@squidharness/squid-hooks-claude-code',
      '@squidharness/squid-hooks-codex',
      '@squidharness/squid-experimental-inspector-profile',
      '@squidharness/squid-experimental-inspector',
      '@squidharness/squid-experimental-ptc-runtime-python',
      '@squidharness/squid-experimental-ralph-bundle',
      '@squidharness/squid-experimental-session-inspector',
      '@squidharness/squid-experimental-session-search',
      '@squidharness/squid-session-title-all-prompts-llm',
      '@squidharness/squid-experimental-session-titles-bundle',
      '@squidharness/squid-skill-badge',
      '@squidharness/squid-experimental-speech-to-text-sensevoice',
      '@squidharness/squid-experimental-speech-to-text',
      '@squidharness/squid-experimental-terminal-bundle',
      '@squidharness/squid-experimental-tool-agent-team',
      '@squidharness/squid-tool-ralph',
      '@squidharness/squid-tool-session-query',
      '@squidharness/squid-tool-terminal',
      '@squidharness/squid-experimental-tool-worktree',
      '@squidharness/squid-experimental-translator',
      '@squidharness/squid-experimental-voice-input-bundle',
      '@squidharness/squid-webhook-github',
      '@squidharness/squid-webhook',
      '@squidharness/squid-experimental-webworker-packer',
      '@squidharness/squid-experimental-webworker-runtime',
      '@squidharness/squid-experimental-worktree',
    ])
  })

  it('excludes private applications from the publish set', () => {
    const root = mkdtempSync(join(tmpdir(), 'squid-release-private-'))
    roots.push(root)
    write(join(root, 'apps/public/package.json'), '{"name":"@squidharness/squid-public","version":"0.0.1"}\n')
    write(join(root, 'apps/private/package.json'), '{"name":"@squidharness/squid-private","version":"0.0.1","private":true}\n')

    expect(releaseFamily('squid').members(root).map(entry => entry.name)).toEqual(['@squidharness/squid-public'])
  })

  it('publishes unlisted experimental packages while retaining private exclusions', () => {
    const root = mkdtempSync(join(tmpdir(), 'squid-release-experimental-'))
    roots.push(root)
    write(join(root, 'packages/experimental/prototype/package.json'), JSON.stringify({
      name: '@squidharness/squid-experimental-prototype',
      version: '0.0.1',
      publishConfig: { access: 'public' },
    }))
    write(join(root, 'packages/experimental/inspector/package.json'), JSON.stringify({
      name: '@squidharness/squid-experimental-inspector',
      version: '0.0.1',
      private: true,
    }))

    expect(releaseFamily('squid').members(root).map(entry => entry.name)).toEqual([
      '@squidharness/squid-experimental-prototype',
    ])
  })

  it('bumps private squid workspaces without adding release tags', () => {
    const root = mkdtempSync(join(tmpdir(), 'squid-release-version-'))
    roots.push(root)
    write(join(root, 'package.json'), '{"version":"0.0.1"}\n')
    write(join(root, 'apps/desktop/package.json'), '{"version":"0.0.1","private":true}\n')
    write(join(root, 'packages/experimental/prototype/package.json'), '{"version":"0.0.1","private":true}\n')
    write(join(root, 'packages/core/unselected/package.json'), '{"version":"0.0.1"}\n')

    const squid = releaseFamily('squid')
    const published = member('packages/core/published', '@squidharness/squid-published')
    const { planned } = planShared(squid, root, [published], '0.0.2')

    expect(planned.map(entry => ({ path: entry.manifestPath, tag: entry.tag }))).toEqual([
      { path: 'package.json', tag: undefined },
      { path: 'packages/core/published/package.json', tag: 'squid-v0.0.2' },
      { path: 'apps/desktop/package.json', tag: undefined },
      { path: 'packages/experimental/prototype/package.json', tag: undefined },
    ])
  })

  it.each(['0.0.2-alpha.1', '0.0.2-canary.1', '0.0.2-rc.1'])(
    'accepts the explicit squid prerelease version %s',
    (version) => {
      const root = mkdtempSync(join(tmpdir(), 'squid-release-prerelease-'))
      roots.push(root)
      write(join(root, 'package.json'), '{"version":"0.0.1"}\n')

      const squid = releaseFamily('squid')
      const published = member('packages/core/published', '@squidharness/squid-published')
      const plan = planShared(squid, root, [published], version)

      expect(plan.version).toBe(version)
      expect(plan.planned[1]?.tag).toBe(`squid-v${version}`)
    },
  )

  it('names one tag for the whole squid family and one per vendored package', () => {
    const squid = releaseFamily('squid')
    const vendor = releaseFamily('vendor')
    const cli = member('apps/cli', '@squidharness/squid')
    const cordis = { ...member('vendor/cordis', '@squidharness/cordis'), version: '4.0.1' }

    expect(squid.tagFor(cli)).toBe('squid-v0.0.1')
    expect(vendor.tagFor(cordis)).toBe('vendor-cordis-v4.0.1')
    // The prefix is constructed, not recovered from a tag: a version with a
    // hyphen would defeat any suffix-stripping.
    expect(vendor.tagPrefixFor({ ...cordis, version: '4.0.0-rc.7' })).toBe('vendor-cordis-v')
    expect(vendor.tagFor({ ...cordis, version: '4.0.0-rc.7' })).toBe('vendor-cordis-v4.0.0-rc.7')
  })

  it('assigns alpha and canary dist-tags only to squid releases', () => {
    const squid = releaseFamily('squid')
    const vendor = releaseFamily('vendor')

    expect(squid.distTagForVersion('0.0.2-alpha.1')).toBe('alpha')
    expect(squid.distTagForVersion('0.0.2-canary.1')).toBe('canary')
    expect(squid.distTagForVersion('0.0.2-rc.1')).toBe('next')
    expect(squid.distTagForVersion('0.0.2')).toBeUndefined()
    expect(vendor.distTagForVersion('4.0.1-alpha.1')).toBe('next')
    expect(vendor.distTagForVersion('4.0.1-canary.1')).toBe('next')
  })

  it('rejects a family whose members disagree on the shared version', () => {
    const squid = releaseFamily('squid')
    const members = [member('apps/cli', '@squidharness/squid'), { ...member('apps/web', '@squidharness/squid-web-frontend'), version: '0.0.2' }]

    expect(() => { squid.verifyVersions(members) }).toThrow(/must share one version/)
    expect(() => { squid.verifyVersions([members[0]!]) }).not.toThrow()
  })

  it('accepts independent vendored versions and rejects an unpublishable one', () => {
    const vendor = releaseFamily('vendor')
    const members = [
      { ...member('vendor/cordis', '@squidharness/cordis'), version: '4.0.1' },
      { ...member('vendor/cosmokit', '@squidharness/cosmokit'), version: '1.8.2' },
    ]

    expect(() => { vendor.verifyVersions(members) }).not.toThrow()
    expect(() => { vendor.verifyVersions([{ ...members[0]!, version: 'latest' }]) }).toThrow(/unpublishable version/)
  })

  it('requires a current official client build only for squid artifacts', () => {
    const squid = releaseFamily('squid')
    const vendor = releaseFamily('vendor')
    const officialEnvironment = officialClientBuildEnvironment(resolve(import.meta.dirname, '../..'))
    vi.stubEnv('SQUID_CLIENT_COMMIT_HASH', officialEnvironment.SQUID_CLIENT_COMMIT_HASH)
    const official = buildFixture(officialEnvironment)
    const defaultBuild = buildFixture({})
    const missing = join(defaultBuild, 'missing')
    write(join(missing, 'package.json'), `${JSON.stringify({ version: officialEnvironment.SQUID_CLIENT_VERSION })}\n`)

    expect(() => { squid.verifyBuildArtifacts(official) }).not.toThrow()
    expect(() => { squid.verifyBuildArtifacts(defaultBuild) }).toThrow(/SQUID_CLIENT_TITLE/)
    expect(() => { squid.verifyBuildArtifacts(missing) }).toThrow(/record.*missing/)
    expect(() => { vendor.verifyBuildArtifacts(missing) }).not.toThrow()

    write(join(official, 'packages/client/example/lib/client.js'), 'module.exports = { changed: true }\n')
    expect(() => { squid.verifyBuildArtifacts(official) }).toThrow(/artifacts differ/)
  })

  it('publishes a dependency before its consumer, and orders ties by name', () => {
    const squid = releaseFamily('squid')
    const members = [
      member('packages/a/consumer', '@squidharness/squid-consumer', { dependencies: { '@squidharness/squid-library': 'workspace:^' } }),
      member('packages/a/library', '@squidharness/squid-library'),
      member('packages/a/zebra', '@squidharness/squid-zebra'),
    ]

    expect(squid.publishOrder(members).order.map(entry => entry.name)).toEqual([
      '@squidharness/squid-library',
      '@squidharness/squid-consumer',
      '@squidharness/squid-zebra',
    ])
  })

  it('publishes on-demand catalog members before squid without adding installed dependencies', () => {
    const squid = member('apps/cli', '@squidharness/squid')
    const providers = ON_DEMAND_BUNDLES.map(name => member(`packages/subagent/${name}`, name))
    const plan = releaseFamily('squid').publishOrder([squid, ...providers])
    expect(plan.order.map(entry => entry.name)).toEqual([...ON_DEMAND_BUNDLES, squid.name])
    expect(squid.manifest).toEqual({})
    expect(plan.droppedPeerEdges).toEqual([])
  })

  it('rejects an advertised provider missing from the public release family', () => {
    expect(() => releaseFamily('squid').publishOrder([member('apps/cli', '@squidharness/squid')]))
      .toThrow('Official catalog prerequisite')
  })

  it('keeps catalog prerequisites ahead of a squid peer declaration', () => {
    const squid = member('apps/cli', '@squidharness/squid')
    const providers = ON_DEMAND_BUNDLES.map(name => member(`packages/subagent/${name}`, name, {
      peerDependencies: { '@squidharness/squid': 'workspace:*' },
    }))
    const plan = releaseFamily('squid').publishOrder([squid, ...providers])
    expect(plan.order.map(entry => entry.name)).toEqual([...ON_DEMAND_BUNDLES, squid.name])
    expect(plan.droppedPeerEdges).toEqual(ON_DEMAND_BUNDLES.map(name => ({ consumer: name, peer: squid.name })))
  })

  it.each(['dependencies', 'optionalDependencies', 'peerDependencies'])(
    'requires exact packed SQUID %s while preserving external ranges', (section) => {
      const pkg = member('packages/example/provider', '@squidharness/squid-provider')
      const family = releaseFamily('squid')
      const manifest = { name: pkg.name, version: pkg.version, [section]: { '@squidharness/squid-tools': pkg.version, external: '^4.0.0' } }
      expect(() => { family.validatePackedManifest(pkg, manifest) }).not.toThrow()
      for (const range of ['workspace:*', '^0.0.1', '~0.0.1', '0.0.2', '*']) {
        expect(() => { family.validatePackedManifest(pkg, { ...manifest, [section]: { '@squidharness/squid-tools': range } }) })
          .toThrow(`packed ${section}.@squidharness/squid-tools must equal`)
      }
    },
  )

  it('checks packed identities and preserves independent vendor versions', () => {
    const pkg = member('vendor/example', '@squidharness/example')
    const family = releaseFamily('vendor')
    expect(() => { family.validatePackedManifest(pkg, { name: pkg.name, version: pkg.version, dependencies: { '@squidharness/squid-tools': '^4.0.0' } }) })
      .not.toThrow()
    expect(() => { family.validatePackedManifest(pkg, { name: '@squidharness/other', version: pkg.version }) }).toThrow('packed identity')
    expect(() => { family.validatePackedManifest(pkg, { name: pkg.name, version: '0.0.2' }) }).toThrow('packed identity')
  })

  it('reports a runtime dependency cycle instead of emitting an arbitrary order', () => {
    const squid = releaseFamily('squid')
    const members = [
      member('packages/a/left', '@squidharness/squid-left', { dependencies: { '@squidharness/squid-right': 'workspace:^' } }),
      member('packages/a/right', '@squidharness/squid-right', { dependencies: { '@squidharness/squid-left': 'workspace:^' } }),
    ]

    expect(() => { squid.publishOrder(members) }).toThrow(/dependency cycle/)
  })

  it('publishes a peer before its consumer', () => {
    const squid = releaseFamily('squid')
    const members = [
      member('packages/a/consumer', '@squidharness/squid-consumer', { peerDependencies: { '@squidharness/squid-zebra': 'workspace:^' } }),
      member('packages/a/zebra', '@squidharness/squid-zebra'),
    ]

    // Name order alone would place the consumer first; the peer edge moves it.
    expect(squid.publishOrder(members).order.map(entry => entry.name)).toEqual([
      '@squidharness/squid-zebra',
      '@squidharness/squid-consumer',
    ])
  })

  it('orders around a peer cycle rather than refusing to publish, and reports the edge it dropped', () => {
    const squid = releaseFamily('squid')
    const members = [
      member('packages/a/left', '@squidharness/squid-left', { peerDependencies: { '@squidharness/squid-right': 'workspace:^' } }),
      member('packages/a/right', '@squidharness/squid-right', { peerDependencies: { '@squidharness/squid-left': 'workspace:^' } }),
    ]

    // Sibling packages declare each other as peers, and npm treats an unmet peer
    // as a warning, so this pair has to publish rather than fail the release.
    const plan = squid.publishOrder(members)
    expect(plan.order.map(entry => entry.name)).toEqual([
      '@squidharness/squid-right',
      '@squidharness/squid-left',
    ])
    // One of the two edges has to give, and which one it is belongs in the log.
    expect(plan.droppedPeerEdges).toEqual([
      { consumer: '@squidharness/squid-right', peer: '@squidharness/squid-left' },
    ])
  })

  it('honours an install edge even when a peer cycle surrounds it', () => {
    const squid = releaseFamily('squid')
    const members = [
      member('packages/a/base', '@squidharness/squid-base', { peerDependencies: { '@squidharness/squid-consumer': 'workspace:^' } }),
      member('packages/a/consumer', '@squidharness/squid-consumer', {
        dependencies: { '@squidharness/squid-base': 'workspace:^' },
        peerDependencies: { '@squidharness/squid-base': 'workspace:^' },
      }),
    ]

    // The install edge is absolute: base publishes first, and the peer edge that
    // would reverse it is the one dropped.
    const plan = squid.publishOrder(members)
    expect(plan.order.map(entry => entry.name)).toEqual([
      '@squidharness/squid-base',
      '@squidharness/squid-consumer',
    ])
    expect(plan.droppedPeerEdges).toEqual([
      { consumer: '@squidharness/squid-base', peer: '@squidharness/squid-consumer' },
    ])
  })

  it('refuses an order that would publish a consumer before a dependency it installs', () => {
    const squid = releaseFamily('squid')
    const members = [
      member('packages/a/alpha', '@squidharness/squid-alpha', { peerDependencies: { '@squidharness/squid-bravo': 'workspace:^' } }),
      member('packages/a/bravo', '@squidharness/squid-bravo', { peerDependencies: { '@squidharness/squid-charlie': 'workspace:^' } }),
      member('packages/a/charlie', '@squidharness/squid-charlie', { dependencies: { '@squidharness/squid-alpha': 'workspace:^' } }),
    ]

    // A cycle of two peer edges closed by one install edge: dropping a peer edge
    // would order this, and the traversal drops the install edge instead. That
    // order would publish charlie before the alpha it installs, so it is refused
    // here rather than published.
    expect(() => { squid.publishOrder(members) })
      .toThrow(/no publish order honours @squidharness\/squid-charlie -> @squidharness\/squid-alpha/)
  })

  it('ignores devDependencies when ordering', () => {
    const squid = releaseFamily('squid')
    const members = [
      member('packages/a/alpha', '@squidharness/squid-alpha', { devDependencies: { '@squidharness/squid-zebra': 'workspace:^' } }),
      member('packages/a/zebra', '@squidharness/squid-zebra'),
    ]

    // A dev dependency is absent from the published package, so it must not move
    // the consumer behind it.
    expect(squid.publishOrder(members).order.map(entry => entry.name)).toEqual([
      '@squidharness/squid-alpha',
      '@squidharness/squid-zebra',
    ])
  })

  it('applies the harness payload policy to squid and keeps upstream payloads for vendored packages', () => {
    const squid = releaseFamily('squid')
    const vendor = releaseFamily('vendor')
    const harness = member('packages/a/library', '@squidharness/squid-library')
    const vendored = member('vendor/cordis', '@squidharness/cordis')

    expect(() => { squid.validatePayload(harness, ['package/lib/index.js', 'package/src/index.ts']) })
      .toThrow(/publishes source file/)
    expect(() => { vendor.validatePayload(vendored, ['package/lib/index.js', 'package/src/index.ts']) }).not.toThrow()
    expect(() => { vendor.validatePayload(vendored, []) }).toThrow(/empty tarball/)
  })

  it('drives the installed entry only for the family that publishes one', () => {
    expect(releaseFamily('squid').installedEntry).toEqual({ packageName: '@squidharness/squid', binPath: 'lib/bin.js' })
    expect(releaseFamily('vendor').installedEntry).toBeUndefined()
  })

  it('rejects an unknown family identifier', () => {
    expect(() => { releaseFamily('native') }).toThrow(/unknown release family/)
  })
})

describe('vendored version baseline', () => {
  it('drops an upstream prerelease segment and increments the patch', () => {
    expect(nextVendorVersion('4.0.0-rc.7', undefined)).toBe('4.0.1')
    expect(nextVendorVersion('1.0.0-rc.5', undefined)).toBe('1.0.1')
    expect(nextVendorVersion('1.8.1', undefined)).toBe('1.8.2')
  })

  it('increments from the last published version when a re-sync restored a lower one', () => {
    // Upstream moved rc.7 -> rc.8 after this repository published 4.0.1;
    // incrementing the manifest alone would name 4.0.1 a second time.
    expect(nextVendorVersion('4.0.0-rc.8', '4.0.1')).toBe('4.0.2')
    expect(nextVendorVersion('4.1.0', '4.0.1')).toBe('4.1.1')
  })

  it('appends a rehearsal prerelease without consuming its release numbers', () => {
    // A rehearsal burns 4.0.1-rc.1 and leaves 4.0.1 free, so the stable release
    // that follows takes those same numbers instead of skipping to 4.0.2.
    expect(nextVendorVersion('4.0.0-rc.7', undefined, 'rc.1')).toBe('4.0.1-rc.1')
    expect(nextVendorVersion('4.0.0-rc.7', '4.0.1-rc.1', 'rc.2')).toBe('4.0.1-rc.2')
    expect(nextVendorVersion('4.0.0-rc.7', '4.0.1-rc.1')).toBe('4.0.1')
    expect(nextVendorVersion('4.0.0-rc.7', '4.0.1')).toBe('4.0.2')
  })
})

describe('version precedence', () => {
  it('orders alpha, canary, and release-candidate versions by semver precedence', () => {
    expect(compareVersions('4.0.1-alpha.1', '4.0.1-canary.1')).toBeLessThan(0)
    expect(compareVersions('4.0.1-canary.1', '4.0.1-rc.1')).toBeLessThan(0)
    expect(compareVersions('4.0.1-rc.1', '4.0.1')).toBeLessThan(0)
  })

  it('ranks a release above the prerelease it follows', () => {
    // git --sort=v:refname disagrees, placing 4.0.1-rc.1 above 4.0.1, which is
    // why the newest published version is chosen here rather than by git.
    expect(compareVersions('4.0.1', '4.0.1-rc.1')).toBeGreaterThan(0)
    expect(compareVersions('4.0.1-rc.1', '4.0.1')).toBeLessThan(0)
  })

  it('compares numeric prerelease fields numerically', () => {
    expect(compareVersions('4.0.1-rc.10', '4.0.1-rc.1')).toBeGreaterThan(0)
    expect(compareVersions('4.0.1-rc.2', '4.0.1-rc.10')).toBeLessThan(0)
  })

  it('ranks a numeric field below an alphanumeric one, and a shorter list below a longer', () => {
    expect(compareVersions('4.0.1-1', '4.0.1-alpha')).toBeLessThan(0)
    expect(compareVersions('4.0.1-rc', '4.0.1-rc.1')).toBeLessThan(0)
    expect(compareVersions('4.0.2', '4.0.1')).toBeGreaterThan(0)
    expect(compareVersions('4.0.1-rc.1', '4.0.1-rc.1')).toBe(0)
  })
})

describe('payload change judgement', () => {
  const sourceShipping = member('vendor/cosmokit', '@squidharness/cosmokit', {
    files: ['lib/index.js', 'lib/types/**/*.d.ts', 'src'],
  })
  const buildOutputOnly = member('vendor/cordis', '@squidharness/cordis', {
    files: ['lib/index.js', 'lib/types/**/*.d.ts', 'bin.js'],
  })

  it('counts the manifest and the files npm always publishes', () => {
    expect(reachesPayload(sourceShipping, 'vendor/cosmokit/package.json')).toBe(true)
    expect(reachesPayload(sourceShipping, 'vendor/cosmokit/README.md')).toBe(true)
    expect(reachesPayload(sourceShipping, 'vendor/cosmokit/src/index.ts')).toBe(true)
  })

  it('counts build inputs for a package whose payload is build output', () => {
    // cordis publishes lib/ only, and lib/ is not tracked: without this, a real
    // source change reads as "nothing changed" and the next publish fails on a
    // version whose bytes moved.
    expect(reachesPayload(buildOutputOnly, 'vendor/cordis/src/context.ts')).toBe(true)
    expect(reachesPayload(buildOutputOnly, 'vendor/cordis/tsconfig.json')).toBe(true)
  })

  it('ignores paths no tarball carries', () => {
    expect(reachesPayload(sourceShipping, 'vendor/cosmokit/tests/unit.spec.ts')).toBe(false)
    expect(reachesPayload(sourceShipping, 'vendor/cosmokit/CHANGELOG.md')).toBe(false)
    // The README pattern is deliberately loose: over-reporting a change costs one
    // unnecessary patch bump, while under-reporting fails the next publish on a
    // version whose bytes moved.
    expect(reachesPayload(sourceShipping, 'vendor/cosmokit/README.i18n.yaml')).toBe(true)
    expect(reachesPayload(member('packages/a/library', '@squidharness/squid-library', { files: ['lib/index.js'] }),
      'packages/a/library/tests/library.spec.ts')).toBe(false)
  })
})
