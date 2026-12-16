/** A renderer over a scripted state, plus the shared data builders, for the Skills section's component specs. */
import { render } from '@testing-library/react'
import { vi } from 'vitest'
import { createSnapshotStore } from '@squidharness/squid-client-store'
import { bindSnapshotSelector } from '@squidharness/squid-client-test-runtime'
import { SkillsSection, type SkillsSectionProps } from '../src/client/SkillsSection.tsx'
import type { SkillsSectionState } from '../src/client/skills-store.ts'
import { translate } from './data.client.ts'

export * from './data.client.ts'

function unusedHook(): never {
  throw new Error('The Skills section reads no global slot source')
}

/**
 * Render the section over a scripted state.
 * @param partial - state fields beyond a ready, empty section.
 * @returns the state store and the action spies.
 */
export function renderSection(partial: Partial<SkillsSectionState> = {}) {
  const store = createSnapshotStore<SkillsSectionState>({
    status: 'ready', error: null, sources: [], installed: [], pending: [], notice: null, review: null, viewer: null, ...partial,
  })
  const actions = {
    load: vi.fn(async () => {}),
    addSource: vi.fn(async (): Promise<null | { code: string; message: string; details?: unknown }> => null),
    removeSource: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    setEnabled: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
    openReview: vi.fn(async () => {}),
    openReviewFile: vi.fn(async () => {}),
    confirmInstall: vi.fn(async () => {}),
    closeReview: vi.fn(),
    openViewer: vi.fn(async () => {}),
    openViewerFile: vi.fn(async () => {}),
    closeViewer: vi.fn(),
  }
  const props = {
    useSkillsSection: bindSnapshotSelector(store), actions, t: translate,
    usePanelInfo: unusedHook, useSessions: unusedHook, useSessionStatus: unusedHook, useSessionRetainInfo: unusedHook,
    useWorkspaces: unusedHook, useResource: unusedHook,
  } as object as SkillsSectionProps
  const view = render(<SkillsSection {...props} />)
  return { store, actions, view }
}
