/**
 * The verify-cordis-config metadata contract: `disabled` is the one entry
 * metadata field whose `!!js` expression the Loader interpolates; every other
 * metadata field must stay static, and a disabled expression must parse.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  bundleManifestPaths,
  bundlePluginDependencyErrors,
  exampleOverlayDependencyErrors,
  metadataExpressionErrors,
  packageTestFixtureDependencyErrors,
  packageTestPluginDependencyErrors,
} from './verify-cordis-config.ts'

describe('verify-cordis-config metadata expressions', () => {
  it('accepts a disabled !!js expression', () => {
    const problems = metadataExpressionErrors(
      { id: 'tool-bash', name: '@squidharness/squid-tool-bash', disabled: { __jsExpr: "process.platform === 'win32'" } },
      '[0]',
    )
    expect(problems).toEqual([])
  })

  it('rejects an expression in a static metadata field', () => {
    const problems = metadataExpressionErrors({ id: { __jsExpr: 'process.platform' }, name: 'pkg' }, '[0]')
    expect(problems).toContain('[0].id: !!js is not interpolated here')
  })

  it('rejects an expression nested below disabled (only the field itself interpolates)', () => {
    const problems = metadataExpressionErrors(
      { id: 'tool-bash', name: 'pkg', disabled: { when: { __jsExpr: 'process.platform' } } },
      '[0]',
    )
    expect(problems).toContain('[0].disabled.when: !!js is not interpolated here')
  })

  it('rejects a disabled expression that does not parse (the loader would fail the boot)', () => {
    const problems = metadataExpressionErrors(
      { id: 'tool-bash', name: 'pkg', disabled: { __jsExpr: 'process.platform ===' } },
      '[0]',
    )
    expect(problems.some(problem => problem.includes('[0].disabled: disabled expression does not parse'))).toBe(true)
  })
})

describe('workspace Bundle discovery and product dependency closures', () => {
  it('discovers a Bundle outside packages/bundle from its manifest declaration', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'squid-bundle-discovery-'))
    try {
      const bundleDir = join(fixture, 'packages/subagent/example')
      const plainDir = join(fixture, 'packages/bundle/plain')
      mkdirSync(bundleDir, { recursive: true })
      mkdirSync(plainDir, { recursive: true })
      writeFileSync(join(bundleDir, 'package.json'), JSON.stringify({
        name: '@squidharness/squid-subagent-example',
        squid: { bundle: { patch: './cordis.patch.yml' } },
      }))
      writeFileSync(join(plainDir, 'package.json'), JSON.stringify({
        name: '@squidharness/squid-plain',
      }))

      expect(bundleManifestPaths(fixture)).toEqual([
        'packages/subagent/example/package.json',
      ])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })

  it('allows a Bundle to mount itself but rejects an undeclared plugin package', () => {
    const manifestPath = 'packages/subagent/example/package.json'
    const file = 'packages/subagent/example/cordis.patch.yml'
    const manifest = {
      name: '@squidharness/squid-subagent-example',
      dependencies: {},
    }
    const self = { file, name: '@squidharness/squid-subagent-example' }
    expect(bundlePluginDependencyErrors(manifestPath, manifest, [self])).toEqual([])
    expect(bundlePluginDependencyErrors(manifestPath, manifest, [
      self,
      { file, name: '@squidharness/squid-missing-plugin' },
    ])).toEqual([
      `${file}: @squidharness/squid-missing-plugin must be declared in ${manifestPath} dependencies`,
    ])
  })
})

describe('example overlay package resolution', () => {
  const installation = { '@squidharness/squid-mcp-client': 'workspace:*' }
  const workspace = {
    '@squidharness/squid-browser-use': 'packages/browser-use/browser-use',
    '@squidharness/squid-experimental-browser-use-playwright-mcp': 'packages/experimental/browser-use-playwright-mcp',
    '@squidharness/squid-mcp-client': 'packages/mcp/mcp-client',
  }
  const browserOverlay = 'apps/cli/config/examples/browser-use/playwright.cordis.yml'
  const memoryOverlay = 'apps/cli/config/examples/mcp-memory/memorix.cordis.yml'

  it('AC-10: resolves an overlay that names an experimental package from workspace packages', () => {
    const references = [
      { file: browserOverlay, name: '@squidharness/squid-browser-use' },
      { file: browserOverlay, name: '@squidharness/squid-experimental-browser-use-playwright-mcp' },
    ]
    expect(exampleOverlayDependencyErrors(references, installation, workspace)).toEqual([])
    expect(exampleOverlayDependencyErrors([
      ...references,
      { file: browserOverlay, name: '@squidharness/squid-missing' },
    ], installation, workspace)).toEqual([
      `${browserOverlay}: @squidharness/squid-missing must be declared in the workspace: `
      + 'an example overlay that names an experimental package runs from a source checkout',
    ])
  })

  it('AC-10: keeps every other overlay on the packages the squid installation declares', () => {
    expect(exampleOverlayDependencyErrors([
      { file: memoryOverlay, name: '@squidharness/squid-mcp-client' },
    ], installation, workspace)).toEqual([])
    expect(exampleOverlayDependencyErrors([
      { file: browserOverlay, name: '@squidharness/squid-experimental-browser-use-playwright-mcp' },
      { file: memoryOverlay, name: '@squidharness/squid-mcp-client' },
      { file: memoryOverlay, name: '@squidharness/squid-browser-use' },
    ], installation, workspace)).toEqual([
      `${memoryOverlay}: @squidharness/squid-browser-use must be declared in `
      + 'apps/cli/package.json dependencies or a bundle manifest',
    ])
  })
})

describe('package-owned Loader test dependency closures', () => {
  it('requires package test configs to declare each named plugin they load', () => {
    const manifestPath = 'packages/example/owner/package.json'
    const file = 'packages/example/owner/tests/fixtures/cordis.yml'
    const manifest = {
      name: '@squidharness/squid-owner',
      dependencies: {},
      devDependencies: {
        '@squidharness/squid-declared': 'workspace:^',
      },
    }
    expect(packageTestPluginDependencyErrors(manifestPath, manifest, [
      { file, name: '@squidharness/squid-owner' },
      { file, name: '@squidharness/squid-declared' },
      { file, name: '@squidharness/squid-missing' },
    ])).toEqual([
      `${file}: @squidharness/squid-missing must be declared in ${manifestPath} dependencies or devDependencies`,
    ])
  })

  it('requires executable package test fixtures to declare their bare imports', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'squid-package-test-entrypoint-'))
    try {
      const packageDir = join(fixture, 'packages/example/owner')
      const driverDir = join(packageDir, 'tests/fixtures/loader')
      mkdirSync(driverDir, { recursive: true })
      writeFileSync(join(packageDir, 'package.json'), JSON.stringify({
        name: '@squidharness/squid-owner',
        devDependencies: {
          '@squidharness/squid-declared': 'workspace:^',
        },
      }))
      writeFileSync(join(driverDir, 'driver.ts'), [
        "import '@squidharness/squid-owner'",
        "import '@squidharness/squid-declared'",
        "import '@squidharness/squid-missing'",
      ].join('\n'))
      writeFileSync(join(driverDir, 'cordis.yml'), '[]\n')
      writeFileSync(join(driverDir, 'fixture.mjs'), "import '@squidharness/squid-declared'\n")
      const unrelatedDir = join(packageDir, 'tests/fixtures/unrelated')
      mkdirSync(unrelatedDir, { recursive: true })
      writeFileSync(join(unrelatedDir, 'driver.ts'), "import '@squidharness/squid-unrelated'\n")

      expect(packageTestFixtureDependencyErrors(fixture)).toEqual([
        'packages/example/owner/tests/fixtures/loader/driver.ts: '
        + '@squidharness/squid-missing must be declared in '
        + 'packages/example/owner/package.json dependencies or devDependencies',
      ])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })

  it('fails loud when package-owned Loader fixtures disappear from the scan', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'squid-empty-package-test-entrypoint-'))
    try {
      expect(packageTestFixtureDependencyErrors(fixture)).toEqual([
        'package test fixture dependency scan found no package-owned Loader configs',
      ])
    } finally {
      rmSync(fixture, { recursive: true, force: true })
    }
  })
})
