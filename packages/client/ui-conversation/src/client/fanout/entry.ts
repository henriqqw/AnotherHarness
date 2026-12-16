/**
 * The fan-out sub-plugin: the composer's "Send to several models…" control
 * and the compare strip under the composer of every Session in a fan-out
 * group (spec session/0004). It composes existing Host operations only.
 */
import type { Context } from '@squidharness/cordis'
import type {} from '@squidharness/squid-api-remotes/client'
import type {} from '@squidharness/squid-api-workspace-controller/client'
import type { ModelCatalog } from '@squidharness/squid-api-session-controller/types'
import type { SessionEventWindow } from '@squidharness/squid-api-session-controller/client'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { randomUUID } from '@squidharness/squid-util-crypto'
import type { SessionId } from '@squidharness/squid-session/types'
import { NS } from '../locales.ts'
import {
  FanOutGroups, memberResult, runFanOut,
  type FanOutChoice, type FanOutGroup, type FanOutMemberResult, type FanOutOperations,
} from './fan-out.ts'
import { FanOutButton, type FanOutButtonInjected, type FanOutCatalogState } from './FanOutButton.tsx'
import { FanOutDock, type FanOutDockInjected } from './FanOutDock.tsx'

declare module '@squidharness/squid-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** A fan-out member being set up, or watched by the compare view. */
    fanOut: unknown
  }
}

/** Workspace navigation the fan-out opens member tabs through. */
interface FanOutNavigation {
  openSession(sessionId: SessionId): void
}

/** Results of the members a compare view watches, by Session. */
export type FanOutResults = Readonly<Record<SessionId, FanOutMemberResult>>

/**
 * Build the Host operations of one fan-out from its source Session.
 * @param ctx - the sub-plugin context.
 * @param sourceId - the Session whose composer sent the fan-out.
 * @returns the operations {@link runFanOut} composes.
 */
export function fanOutOperations(ctx: Context, sourceId: SessionId): FanOutOperations {
  const navigation = ctx.get('uiWorkspace') as unknown as FanOutNavigation
  return {
    create: () => {
      const workspaceId = ctx.get('workspaces')?.list.getSnapshot().items
        .find(item => item.sessionIds.includes(sourceId))?.workspaceId
      const cwd = ctx.sessions.list.getSnapshot().byId[sourceId]?.cwd
      return ctx.sessions.create(workspaceId !== undefined ? { workspaceId } : cwd !== undefined ? { cwd } : {})
    },
    // No boundary: the Host cuts at the latest completed turn.
    fork: () => ctx.sessions.fork({ sessionId: sourceId }),
    selectModel: async (sessionId, model) => {
      const selected = await ctx.remote.session.selectModel({ sessionId, ...model })
      if (!selected.ok) throw new Error(`${selected.error.code}: ${selected.error.message}`)
    },
    prompt: (sessionId, text) => ctx.sessions.using(sessionId, { source: 'fanOut' }, async (reference) => {
      const binding = await reference.ready
      const result = await binding.session.prompt([{ type: 'text', text }], 'queue')
      if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
    }),
    open: (sessionId) => { navigation.openSession(sessionId) },
  }
}

/** The fan-out sub-plugin, mounted by the Conversation plugin. */
export const fanOutEntry = {
  name: 'conversation-fan-out',
  inject: ['slots', 'sessions', 'remote', 'uiWorkspace', 'locale'],
  apply(ctx: Context): void {
    const groups = new FanOutGroups(typeof localStorage === 'undefined' ? undefined : localStorage)
    const catalog = createSnapshotStore<FanOutCatalogState>({ status: 'idle', groups: [] })
    const results = createSnapshotStore<FanOutResults>({})
    const loadCatalog = (): void => {
      if (catalog.getSnapshot().status === 'loading') return
      catalog.set({ ...catalog.getSnapshot(), status: 'loading' })
      ctx.remote.session.modelCatalog().then((response) => {
        catalog.set(response.ok ? { status: 'ready', groups: groupsOf(response.value) } : { status: 'error', groups: [] })
      }, () => { catalog.set({ status: 'error', groups: [] }) })
    }
    const sendFanOut = async (sourceId: SessionId, prompt: string, choices: readonly FanOutChoice[]): Promise<FanOutGroup> => {
      const group = await runFanOut(fanOutOperations(ctx, sourceId), {
        id: randomUUID(), sourceId, prompt, choices, now: Date.now(),
        blank: ctx.sessions.list.getSnapshot().byId[sourceId]?.blank !== false,
      })
      groups.record(group)
      return group
    }
    const watchGroup = (group: FanOutGroup): (() => void) => {
      const stops = group.members.flatMap((member) => {
        const sessionId = member.sessionId
        if (sessionId === undefined) return []
        const reference = ctx.sessions.retain(sessionId, { source: 'fanOut' })
        const publish = (window: SessionEventWindow): void => {
          results.set({ ...results.getSnapshot(), [sessionId]: memberResult(window.entries, group.prompt) })
        }
        let stopEvents = (): void => {}
        let released = false
        reference.ready.then((binding) => {
          if (released) return
          publish(binding.eventSource.getSnapshot())
          stopEvents = binding.eventSource.subscribe(() => { publish(binding.eventSource.getSnapshot()) })
        }, () => {
          // A member that cannot open keeps its pending result; its tab reports the failure.
        })
        return [() => {
          released = true
          stopEvents()
          reference.release()
        }]
      })
      return () => { for (const stop of stops) stop() }
    }
    ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
      name: 'conversation.input.right',
      id: 'fan-out',
      order: 50,
      locale: NS,
      inject: (): FanOutButtonInjected => ({
        hooks: { fanOutCatalog: catalog },
        loadModelCatalog: loadCatalog,
        sendFanOut,
      }),
    }, FanOutButton))
    ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
      name: 'conversation.composer.dock',
      id: 'fan-out',
      order: 30,
      locale: NS,
      inject: (): FanOutDockInjected => ({
        hooks: { fanOutGroups: groups.state, fanOutResults: results },
        watchGroup,
        openSession: (sessionId) => { (ctx.get('uiWorkspace') as unknown as FanOutNavigation).openSession(sessionId) },
      }),
    }, FanOutDock))
  },
}

/**
 * The picker's model list: every routable model of every provider group.
 * @param catalog - the Host model catalog.
 * @returns provider groups with their models as choices.
 */
export function groupsOf(catalog: ModelCatalog): FanOutCatalogState['groups'] {
  const routable = new Set(catalog.routableProviders)
  return catalog.groups.filter(group => routable.has(group.id) && group.models.length > 0).map(group => ({
    id: group.id,
    name: group.name,
    choices: group.models.map(model => ({
      model: { provider: group.id, model: model.id },
      label: model.name === '' ? model.id : model.name,
    })),
  }))
}
