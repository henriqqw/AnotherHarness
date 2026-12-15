/**
 * The `settingsNavigation` service contract. ui-settings-general provides it
 * from the shell it renders; any feature that sends the user to a Settings
 * page (a picker's "Manage models…", an error row's "Open provider settings")
 * injects it instead of reaching into the shell.
 */

/** Where {@link SettingsNavigation.open} takes the user. */
export interface SettingsNavigationTarget {
  /** Registered `settings.section` id. */
  section: string
  /** Row on that page to scroll into view and highlight: its `data-settings-row` value. */
  anchor?: string
}

/** Opens Settings on one page, optionally at one row. */
export interface SettingsNavigation {
  /**
   * Open Settings on a page. An anchor scrolls its row into view and
   * highlights it once the page renders the row. When the open page holds
   * unsaved changes the shell asks before leaving it.
   * @param target - the page and the optional row.
   */
  open(target: SettingsNavigationTarget): void
}

declare module '@anotherharness/cordis' {
  interface Context {
    settingsNavigation: SettingsNavigation
  }
}
