/** The source-control type's chip title: the branch glyph before the type's label. */
import type { ReactNode } from 'react'
import { IconBranchOutlineRegular } from '@squidharness/squid-client-ui-primitives'
import type { PropsRuntime } from '@squidharness/squid-client-ui-slots'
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
