/**
 * Chip titles: the branch glyph before the Source Control label, followed by
 * the number of changed files when it is not zero (`Source Control · 4`; the
 * tab contract has no badge field, so the count rides the title), and a
 * comparison's file icon before its name.
 */
import type { ReactNode } from 'react'
import { FileTypeIcon, IconBranchOutlineRegular, classifyFileType } from '@squidharness/squid-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import { parseScmDiffAddress } from './diff-address.ts'
import { splitPath } from './model.ts'
import { chipCountOf, useShared } from './view-state.ts'
import type {} from './locales.ts'
import css from './SourceControlBody.module.css'

/** The Source Control chip's props: the tab information hook and the namespace's copy. */
export type SourceControlTitleProps = PropsRuntime<'sidebar.right.pane.tab.title'> & PropsLocale<'sidebarSourceControl'>

/**
 * The title as the chip and a floating panel's header show it.
 * @param props - the tab information hook and copy.
 * @returns the branch glyph followed by the tab's title text and the change count.
 */
export function SourceControlTitle({ useTabInfo, t }: SourceControlTitleProps): ReactNode {
  const { tab } = useTabInfo()
  const count = useShared(chipCountOf(tab.id))
  return (
    <>
      <IconBranchOutlineRegular className={css.titleIcon} />
      {count > 0 ? t('title.count', { label: tab.title, count: String(count) }) : tab.title}
    </>
  )
}

/**
 * A comparison tab's title: the compared file's type icon before the tab's title text.
 * @param props - the tab information hook.
 * @returns the file icon followed by the title text.
 */
export function DiffTitle({ useTabInfo }: PropsRuntime<'sidebar.right.pane.tab.title'>): ReactNode {
  const { tab } = useTabInfo()
  const path = parseScmDiffAddress(tab.navigation.address)?.path ?? ''
  return (
    <>
      <FileTypeIcon kind={classifyFileType(splitPath(path).name)} size={16} className={css.titleIcon} />
      {tab.title}
    </>
  )
}
