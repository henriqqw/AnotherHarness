/** The Connectors settings page and the GitHub entry of the Plugins page. */

import { useEffect, type ReactNode } from 'react'
import { SettingsPage } from '@squidharness/squid-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@squidharness/squid-client-ui-slots'
import type {} from '@squidharness/squid-client-ui-settings/client'
import type {} from '@squidharness/squid-client-ui-plugin-manager/client'
import type { GitHubConnectorFace, GitHubConnectorState } from './github-controller.ts'
import { GitHubCard, statusText, type GitHubCardProps } from './GitHubCard.tsx'
import css from './ConnectorsSection.module.css'

/** Props the renderer binds for the Connectors section. */
export type ConnectorsSectionProps =
  PropsRuntime<'settings.section'>
  & PropsLocale<'settings.connectors'>
  & InjectFace<GitHubConnectorFace>

/** Props the renderer binds for the GitHub entry of the Plugins page. */
export type GitHubPluginItemProps =
  PropsRuntime<'plugins.item'>
  & PropsLocale<'settings.connectors'>
  & InjectFace<GitHubConnectorFace>

/** One connector the page lists: its id and its card. */
interface ConnectorEntry {
  readonly id: string
  readonly Card: (props: GitHubCardProps) => ReactNode
}

/** The connectors the page lists, in display order. */
const CONNECTORS: readonly ConnectorEntry[] = [
  { id: 'github', Card: GitHubCard },
]

function cardProps(props: ConnectorsSectionProps | GitHubPluginItemProps, state: GitHubConnectorState): GitHubCardProps {
  const { t, load, connect, cancelLogin, saveToken, disconnect } = props
  return { t, state, actions: { load, connect, cancelLogin, saveToken, disconnect } }
}

/**
 * Render the Connectors page: one card per connector.
 * @param props - locale copy, the GitHub snapshot, and its actions.
 * @returns the page.
 */
export function ConnectorsSection(props: ConnectorsSectionProps): ReactNode {
  const card = cardProps(props, props.useGithubConnector(snapshot => snapshot))
  return (
    <SettingsPage title={props.t('nav')} description={props.t('intro')}>
      <div className={css.cards}>
        {CONNECTORS.map(({ id, Card }) => <Card key={id} {...card} />)}
      </div>
    </SettingsPage>
  )
}

/**
 * Render the GitHub entry of the Plugins page: the status line as the card's
 * one-liner, or the connector card as the plugin's page.
 * @param props - the view asked for, locale copy, the GitHub snapshot, and its actions.
 * @returns the status line, or the card.
 */
export function GitHubPluginItem(props: GitHubPluginItemProps): ReactNode {
  const card = cardProps(props, props.useGithubConnector(snapshot => snapshot))
  const { load } = props
  const summary = props.view === 'summary'
  useEffect(() => { if (summary) load() }, [summary, load])
  return summary ? statusText(card.t, card.state) : <GitHubCard {...card} />
}
