/** Chip titles: the branch glyph before the Source Control label, and a comparison's file icon before its name. */
import type { ReactNode } from 'react'
import { FileTypeIcon, IconBranchOutlineRegular, classifyFileType } from '@squidharness/squid-client-ui-primitives'
import type { PropsRuntime } from '@squidharness/squid-client-ui-slots'
import { parseScmDiffAddress } from './diff-address.ts'
import { splitPath } from './model.ts'
import css from './SourceControlBody.module.css'

/**
 * The title as the chip and a floating panel's header show it.
 * @param props - the tab information hook.
 * @returns the branch glyph followed by the tab's title text.
 */
export function SourceControlTitle({ useTabInfo }: PropsRuntime<'sidebar.right.pane.tab.title'>): ReactNode {
  const { tab } = useTabInfo()
  return (
    <>
      <IconBranchOutlineRegular className={css.titleIcon} />
      {tab.title}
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
