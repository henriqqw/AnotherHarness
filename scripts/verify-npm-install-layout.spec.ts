import { describe, expect, it } from 'vitest'
import type { NpmPackageLock, RegistryIndex } from './benchmark-npm-resolution.ts'
import {
  assertDualSquidInstallLayout,
  assertResolutionWorkBudget,
  buildDualSquidRegistry,
  MAX_RESOLUTION_WORK_UNITS,
} from './verify-npm-install-layout.ts'

function validLayout(): NpmPackageLock {
  return {
    lockfileVersion: 3,
    packages: {
      '': { dependencies: { '@squidharness/squid': '0.2.0', 'squid-previous': 'npm:@squidharness/squid@0.1.0' } },
      'node_modules/@squidharness/cordis': { version: '4.0.1' },
      'node_modules/@squidharness/squid': {
        version: '0.2.0',
        dependencies: { '@squidharness/squid-child': '^0.2.0' },
        peerDependencies: { '@squidharness/cordis': '^4.0.1' },
      },
      'node_modules/@squidharness/squid-child': {
        version: '0.2.0',
        dependencies: { '@squidharness/squid-leaf': '^0.2.0' },
      },
      'node_modules/@squidharness/squid-leaf': { version: '0.2.0' },
      'node_modules/squid-previous': {
        name: '@squidharness/squid',
        version: '0.1.0',
        dependencies: { '@squidharness/squid-child': '^0.1.0' },
        peerDependencies: { '@squidharness/cordis': '^4.0.1' },
      },
      'node_modules/squid-previous/node_modules/@squidharness/squid-child': {
        version: '0.1.0',
        dependencies: { '@squidharness/squid-leaf': '^0.1.0' },
      },
      'node_modules/squid-previous/node_modules/@squidharness/squid-leaf': { version: '0.1.0' },
    },
  }
}

describe('npm install layout verifier', () => {
  it('creates two incompatible versions of every SQUID package', () => {
    const index: RegistryIndex = new Map([
      ['@squidharness/squid', new Map([['0.1.1-rc.2', {
        name: '@squidharness/squid',
        version: '0.1.1-rc.2',
        dependencies: { '@squidharness/squid-child': '^0.1.1-rc.2' },
        peerDependencies: { '@squidharness/cordis': '^4.0.1' },
      }]])],
      ['@squidharness/squid-child', new Map([['0.1.1-rc.2', {
        name: '@squidharness/squid-child',
        version: '0.1.1-rc.2',
      }]])],
      ['@squidharness/cordis', new Map([['4.0.1', {
        name: '@squidharness/cordis',
        version: '4.0.1',
      }]])],
    ])

    const dual = buildDualSquidRegistry(index, '0.1.1-rc.2')

    expect([...dual.get('@squidharness/squid')?.keys() ?? []]).toEqual(['0.1.0', '0.2.0'])
    expect(dual.get('@squidharness/squid')?.get('0.1.0')).toMatchObject({
      version: '0.1.0',
      dependencies: { '@squidharness/squid-child': '^0.1.0' },
      peerDependencies: { '@squidharness/cordis': '^4.0.1' },
    })
    expect(dual.get('@squidharness/squid')?.get('0.2.0')).toMatchObject({
      version: '0.2.0',
      dependencies: { '@squidharness/squid-child': '^0.2.0' },
    })
    expect(dual.get('@squidharness/cordis')).toBe(index.get('@squidharness/cordis'))
  })

  it('accepts isolated SQUID releases with one shared Cordis installation', () => {
    expect(assertDualSquidInstallLayout(validLayout())).toEqual({
      squidPackagesPerVersion: 3,
      checkedSquidEdges: 4,
    })
  })

  it.each([
    ['react', 'node_modules/react'],
    ['react-dom', 'node_modules/react-dom'],
    ['react', 'node_modules/squid-previous/node_modules/react'],
    ['react-dom', 'node_modules/squid-previous/node_modules/react-dom'],
  ])('rejects browser runtime %s installed at %s in the SQUID-only consumer', (name, path) => {
    const layout = validLayout()
    const packages = { ...layout.packages, [path]: { version: '18.3.1' } }
    expect(() => assertDualSquidInstallLayout({ ...layout, packages })).toThrow(
      `${path}: ${name} is a browser build input`,
    )
  })

  it('rejects an internal edge that crosses release versions', () => {
    const layout = validLayout()
    const packages = { ...layout.packages }
    Reflect.deleteProperty(packages, 'node_modules/squid-previous/node_modules/@squidharness/squid-leaf')

    expect(() => assertDualSquidInstallLayout({ ...layout, packages })).toThrow(
      'node_modules/squid-previous/node_modules/@squidharness/squid-child: dependencies '
      + '@squidharness/squid-leaf resolves to node_modules/@squidharness/squid-leaf@0.2.0, expected 0.1.0',
    )
  })

  it('rejects a second Cordis installation', () => {
    const layout = validLayout()
    const packages = {
      ...layout.packages,
      'node_modules/squid-previous/node_modules/@squidharness/cordis': { version: '4.0.1' },
    }

    expect(() => assertDualSquidInstallLayout({ ...layout, packages })).toThrow(
      'expected one shared @squidharness/cordis',
    )
  })
})

describe('resolution work budget', () => {
  it('accepts the measured dual-release graph', () => {
    expect(assertResolutionWorkBudget({ squidPackagesPerVersion: 277, checkedSquidEdges: 2524 }))
      .toBe(699_148)
  })

  it('accepts a graph exactly at the budget and rejects one internal edge above it', () => {
    const packages = 350
    const edgesAtBudget = Math.floor(MAX_RESOLUTION_WORK_UNITS / packages)

    expect(packages * edgesAtBudget).toBe(MAX_RESOLUTION_WORK_UNITS)
    expect(assertResolutionWorkBudget({ squidPackagesPerVersion: packages, checkedSquidEdges: edgesAtBudget }))
      .toBe(MAX_RESOLUTION_WORK_UNITS)
    expect(() => assertResolutionWorkBudget({
      squidPackagesPerVersion: packages,
      checkedSquidEdges: edgesAtBudget + 1,
    })).toThrow(`= ${String(MAX_RESOLUTION_WORK_UNITS + packages)} unit(s), budget ${String(MAX_RESOLUTION_WORK_UNITS)} unit(s)`)
  })

  it('accepts the headroom and rejects a runaway graph with its own measured counts', () => {
    expect(assertResolutionWorkBudget({ squidPackagesPerVersion: 300, checkedSquidEdges: 2800 }))
      .toBe(840_000)
    expect(() => assertResolutionWorkBudget({ squidPackagesPerVersion: 400, checkedSquidEdges: 3000 }))
      .toThrow('400 package(s) per release x 3000 internal edge(s) = 1200000 unit(s), budget 875000 unit(s)')
  })
})
