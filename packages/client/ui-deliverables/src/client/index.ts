/**
 * Deliverables plugin, browser half: registers the changed-files card and
 * delivery cards into the chat view's turn-tail list, the `changes-review`
 * right-Sidebar tab type that reviews one turn's changed files one comparison
 * at a time and sends line comments on them to the agent, the comparison view
 * other views render through the `deliverables.file.diff` slot, and provides the
 * `chatFileMentions` service that links inline-code mentions of produced or
 * delivered files in the closing prose.
 * All policy lives here — the supported mutation calls, mention matching, row
 * cap, and copy — so composing this plugin out of cordis.yml removes every
 * surface; the owning view renders an empty list and inert prose at zero cost.
 */
import './file-actions.ts'
import type { Context as ClientContext } from '@squidharness/cordis'
import type {} from '@squidharness/squid-api-remotes/client'
import type {} from '@squidharness/squid-api-session-controller/client'
import type {} from '@squidharness/squid-client-connection/client'
import type { ChatFileMentions } from '@squidharness/squid-client-ui-chat/client'
import type {} from '@squidharness/squid-client-locale/client'
import type {} from '@squidharness/squid-client-ui-conversation/client'
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type {} from '@squidharness/squid-client-ui-sidebar-right/client'
import type {} from '@squidharness/squid-client-ui-settings/client'
import { changesReviewAddress } from '../changes.ts'
import { ChangesDiffStore } from './changes-diff.ts'
import { ChangesSummaryStore } from './changes-summary.ts'
import { PresentedOpenController } from './present-open.ts'
import { PresentRow } from './PresentRow.tsx'
import { DeliverablesTail, type DeliverablesInjected } from './Deliverables.tsx'
import { ReviewTab, type ReviewInjected } from './ReviewTab.tsx'
import { CHANGES_REVIEW_ID, changesReviewDefinition } from './review-definition.ts'
import { createReviewStore } from './review-store.ts'
import { ReviewCommentsController } from './review-comments.ts'
import { en, NS, zh, type DeliverablesKey } from './locales.ts'
import {
  deliverablesDefinition, presentedForClosing, producedFileMentions, selectProducedFiles,
} from './turn-deliverables.ts'

import { FileDiffSlot, type FileDiffOwnerProps } from './FileDiff.tsx'

// The comparison view's shapes, for views that render it through `deliverables.file.diff` (Source Control).
export type { DiffSelectionLayer, FileDiffOwnerProps } from './FileDiff.tsx'
export type { ChangesDiffState } from './changes-diff.ts'

declare module '@squidharness/squid-api-session-controller/client' {
  interface SessionReferenceSourceMap {
    /** A review's line comments being sent to the reviewed Session. */
    reviewComments: unknown
  }
}

declare module '@squidharness/squid-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Changed-files card, review tab, delivery card, and file-mention copy. */
    'deliverables': DeliverablesKey
  }
  interface SlotMap {
    /**
     * A file comparison drawn as the review tab draws it, for another view
     * that shows one (Source Control's comparison tab). That view declares the
     * slot as a child and renders it with the comparison state and layout;
     * this plugin fills it, so composing it out leaves the comparison empty.
     */
    'deliverables.file.diff': { kind: 'single'; scope: 'session'; owner: FileDiffOwnerProps }
  }
}

/** Required services for the tail-slot and tab-type registrations and their dictionaries. */
export const inject = ['slots', 'locale', 'uiConversation', 'remote', 'remote.session', 'sidebarRightTabs', 'sidebarRight', 'configForms', 'sessions']

/**
 * Client plugin body: register the dictionaries, the turn-tail entry, and the comparison tab type.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  const opener = new PresentedOpenController()
  const summaries = new ChangesSummaryStore()
  const diffs = new ChangesDiffStore()
  const reviewComments = new ReviewCommentsController(typeof localStorage === 'undefined' ? undefined : localStorage)
  ctx.effect(() => () => Promise.all([opener.dispose(), summaries.dispose(), diffs.dispose()]))
  ctx.on('connection/reset', () => {
    opener.resetHost()
    summaries.reset()
    diffs.reset()
  })
  ctx.uiConversation.events.register(deliverablesDefinition)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-deliverables: dictionaries')
  ctx.slots.inject(
    'conversation.chat.turnTail',
    () => ctx.slots.register({
      name: 'conversation.chat.turnTail',
      id: '@squidharness/squid-client-ui-deliverables',
      locale: NS,
      children: { 'deliverables.file.actions': { kind: 'list', scope: 'session' } },
      inject: (): DeliverablesInjected => ({
        hooks: { changesDiff: diffs.state, presentedOpen: opener.state, presentedHost: opener.host, changesSummary: summaries.state,
          showCodeDiff: ctx.configForms.developerTools.enabled },
        loadChangesDiff: (sessionId, seq, index) => diffs.load(sessionId, seq, index),
        reloadPresentedHost: () => opener.loadHost(),
        loadChangesSummary: (sessionId, seq) => summaries.load(sessionId, seq),
        openPresented: (sessionId, seq, index, action, application) => opener.open(sessionId, seq, index, action, application),
        openChanged: (sessionId, seq, index, action, application) => opener.openChanged(sessionId, seq, index, action, application),
        openChangesReview: (coordinates, index) => {
          ctx.sidebarRight.openResource(changesReviewAddress(coordinates), { params: { index } })
        },
      }),
    }, DeliverablesTail),
  )
  ctx.slots.inject('deliverables.file.diff', () => ctx.slots.register({ name: 'deliverables.file.diff', locale: NS }, FileDiffSlot))
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
    { name: 'tool.call.toolview', key: 'present', locale: NS }, PresentRow,
  ))
  const t = ctx.locale.bind(NS)
  ctx.effect(() => ctx.sidebarRightTabs.register(changesReviewDefinition(t)), 'ui-deliverables: changes-review type')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
    {
      name: 'sidebar.right.pane.tab', key: CHANGES_REVIEW_ID, locale: NS, store: createReviewStore(),
      children: { 'deliverables.review.file.actions': { kind: 'list', scope: 'session' } },
      inject: (): ReviewInjected => ({
        hooks: {
          changesSummary: summaries.state, changesDiff: diffs.state, presentedOpen: opener.state, presentedHost: opener.host,
          reviewComments: reviewComments.state,
        },
        addReviewComment: (sessionId, comment) => { reviewComments.add(sessionId, comment) },
        removeReviewComment: (sessionId, id) => { reviewComments.remove(sessionId, id) },
        // The review goes through the ordinary prompt path, so the logged user message is what the model sees.
        sendReviewComments: (sessionId, seq, stale) => ctx.sessions.using(sessionId, { source: 'reviewComments' }, async (reference) => {
          const binding = await reference.ready
          return reviewComments.send(sessionId, seq, {
            running: () => binding.session.getSnapshot().running,
            prompt: async (text, mode) => (await binding.session.prompt([{ type: 'text', text }], mode)).ok,
          }, stale)
        }),
        loadChangesSummary: (sessionId, seq) => summaries.load(sessionId, seq),
        loadChangesDiff: (sessionId, seq, index) => diffs.load(sessionId, seq, index),
        reloadPresentedHost: () => opener.loadHost(),
        openChanged: (sessionId, seq, index, action, application) => opener.openChanged(sessionId, seq, index, action, application),
      }),
    },
    ReviewTab,
  )), 'ui-deliverables: changes-review body')
  // The prose side of the same vocabulary: the chat view reaches this face
  // via ctx.get, so its absence — this plugin composed out — is the off state.
  const mentions: ChatFileMentions = {
    forClosing(owner) {
      const paths = selectProducedFiles(owner)
      const presented = presentedForClosing(owner)
      if (paths === null && presented.length === 0) return undefined
      return producedFileMentions([...new Set([...paths ?? [], ...presented.map(file => file.path)])], owner.openFile,
        path => t('presented.previewButton', { name: path }),
        owner.turn.data.get('deliverables')?.produced.filter(operation => operation.seq <= owner.seq))
    },
  }
  ctx.provide('chatFileMentions', mentions)
}
