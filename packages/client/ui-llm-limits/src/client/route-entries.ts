/** Helpers shared by the chain and combo editors for ordered route lists. */
import type { ModelCatalog } from '@anotherharness/ah-api-session-controller/types'
import type { FallbackRoute } from '@anotherharness/ah-llm-fallback/types'

/**
 * Name a route as `provider/model`.
 * @param route - one entry.
 * @returns its route label.
 */
export function routeLabel(route: FallbackRoute): string {
  return `${route.provider}/${route.model}`
}

/**
 * Whether two entries name the same provider and model.
 * @param left - one entry.
 * @param right - another entry.
 * @returns true for the same route, whatever their efforts.
 */
export function sameRoute(left: FallbackRoute, right: FallbackRoute): boolean {
  return left.provider === right.provider && left.model === right.model
}

/**
 * Move one entry to another position.
 * @param entries - the list.
 * @param from - index of the moved entry.
 * @param to - its index afterwards.
 * @returns a new list.
 */
export function movedTo(entries: readonly FallbackRoute[], from: number, to: number): FallbackRoute[] {
  const next = [...entries]
  const [entry] = next.splice(from, 1)
  next.splice(to, 0, entry as FallbackRoute)
  return next
}

/**
 * Replace an entry's effort.
 * @param entry - one entry.
 * @param effort - the chosen effort; empty sends the model's default.
 * @returns the entry with that effort.
 */
export function withEffort(entry: FallbackRoute, effort: string): FallbackRoute {
  const { reasoningEffort: _dropped, ...route } = entry
  return effort === '' ? route : { ...route, reasoningEffort: effort as FallbackRoute['reasoningEffort'] & string }
}

/**
 * Effort choices for one entry: the model's own, plus the saved one when the model does not offer it.
 * @param entry - one entry.
 * @param catalog - the Host's model catalog, or null before it loads.
 * @returns effort ids in catalog order.
 */
export function effortOptions(entry: FallbackRoute, catalog: ModelCatalog | null): string[] {
  const offered = catalog?.groups.find(group => group.id === entry.provider)?.models
    .find(model => model.id === entry.model)?.reasoning?.efforts.map(effort => effort.id) ?? []
  const saved = entry.reasoningEffort
  return saved === undefined || offered.includes(saved) ? offered : [...offered, saved]
}
