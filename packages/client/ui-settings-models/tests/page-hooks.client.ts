/** The health and catalog faces a directly rendered Models page needs, idle until a test checks a provider. */
import { vi } from 'vitest'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import type { ModelCatalog } from '@squidharness/squid-api-remotes/client'
import { ProviderHealthStore } from '../src/client/health-store.ts'
import type { ModelsOperations } from '../src/client/operations.ts'

/**
 * Idle page hooks: a health store over `operations` (or one whose checks never settle) and a catalog.
 * @param operations - Host operations the health checks call.
 * @param catalog - the model catalog the cards count from; null while unloaded.
 * @returns the props to spread onto `ModelsSection`.
 */
export function pageHooks(operations?: Pick<ModelsOperations, 'checkProvider' | 'checkAllProviders'>, catalog: ModelCatalog | null = null) {
  const health = new ProviderHealthStore(operations ?? {
    checkProvider: vi.fn(() => new Promise<never>(() => {})),
    checkAllProviders: vi.fn(() => new Promise<never>(() => {})),
  })
  const catalogStore = createSnapshotStore<ModelCatalog | null>(catalog)
  return {
    health,
    useHealth: bindSnapshotSelector(health.store),
    useCatalog: bindSnapshotSelector(catalogStore),
    catalogStore,
  }
}
