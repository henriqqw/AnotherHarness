/** Locale bundles for the Connectors settings section and the GitHub plugin page. */

/** Locale keys the section and the GitHub card render. */
export type ConnectorsSettingsLocaleKey =
  | 'nav' | 'intro' | 'searchKeywords'
  | 'githubTitle' | 'githubDescription'
  | 'statusLoading' | 'statusLoadFailed' | 'retry'
  | 'statusConnected' | 'statusDisconnected' | 'statusMissing' | 'cliVersion'
  | 'installCli' | 'missingHint' | 'recheck'
  | 'connect' | 'useToken'
  | 'codeLabel' | 'codeHint' | 'copy' | 'copied' | 'openDevicePage' | 'waiting' | 'starting' | 'cancel'
  | 'tokenLabel' | 'tokenHint' | 'createToken' | 'save' | 'saving'
  | 'disconnect' | 'disconnectConfirm' | 'disconnecting'
  | 'capabilities' | 'capCommit' | 'capBranches' | 'capRead'
  | 'failCliMissing' | 'failLogin' | 'failLoginPlain' | 'failGitSetup' | 'failTimeout'
  | 'failLogout' | 'failUnavailable'

/** English copy. */
export const en: Record<ConnectorsSettingsLocaleKey, string> = {
  nav: 'Connectors',
  intro: 'Accounts the agent can use from the chat. Credentials stay with each service\'s own tools on this machine.',
  searchKeywords: 'github, git, connector, token, gh, push, commit, pull request',
  githubTitle: 'GitHub',
  githubDescription: 'Lets the agent commit, push, open pull requests and read issues with your GitHub account.',
  statusLoading: 'Checking the GitHub CLI…',
  statusLoadFailed: 'The GitHub connection could not be checked.',
  retry: 'Retry',
  statusConnected: 'Connected as @{login}',
  statusDisconnected: 'Not connected',
  statusMissing: 'GitHub CLI not found',
  cliVersion: 'GitHub CLI {version}',
  installCli: 'Install GitHub CLI',
  missingHint: 'The connector signs in through the GitHub CLI (gh). Install it, then check again.',
  recheck: 'Check again',
  connect: 'Connect',
  useToken: 'Use a token',
  codeLabel: 'One-time code',
  codeHint: 'Enter this code on GitHub to authorize the GitHub CLI.',
  copy: 'Copy',
  copied: 'Copied',
  openDevicePage: 'Open github.com/login/device',
  waiting: 'Waiting for authorization…',
  starting: 'Asking GitHub for a code…',
  cancel: 'Cancel',
  tokenLabel: 'Personal access token',
  tokenHint: 'Needs the {scopes} scopes. The token is stored by the GitHub CLI, not by the agent.',
  createToken: 'Create a token',
  save: 'Save',
  saving: 'Saving…',
  disconnect: 'Disconnect',
  disconnectConfirm: 'Disconnect GitHub? The agent can no longer push or open pull requests.',
  disconnecting: 'Disconnecting…',
  capabilities: 'What the agent can do',
  capCommit: 'Commit and push your changes',
  capBranches: 'Create branches and pull requests',
  capRead: 'Read issues and pull requests',
  failCliMissing: 'The GitHub CLI is not installed.',
  failLogin: 'GitHub sign-in failed: {message}',
  failLoginPlain: 'GitHub sign-in failed.',
  failGitSetup: 'Signed in, but Git could not be set up to use it: {message}',
  failTimeout: 'The code expired. Connect again to get a new one.',
  failLogout: 'GitHub sign-out failed: {message}',
  failUnavailable: 'The request did not reach SQUID. Try again.',
}

/** Simplified Chinese copy. */
export const zh: Record<ConnectorsSettingsLocaleKey, string> = {
  nav: '连接器',
  intro: '智能体可在聊天中使用的账户。凭据由各服务在本机的工具保存。',
  searchKeywords: 'github, git, 连接器, 令牌, token, gh, 推送, 提交, 拉取请求',
  githubTitle: 'GitHub',
  githubDescription: '让智能体用你的 GitHub 账户提交、推送、创建拉取请求并阅读议题。',
  statusLoading: '正在检查 GitHub CLI…',
  statusLoadFailed: '无法检查 GitHub 连接。',
  retry: '重试',
  statusConnected: '已连接为 @{login}',
  statusDisconnected: '未连接',
  statusMissing: '未找到 GitHub CLI',
  cliVersion: 'GitHub CLI {version}',
  installCli: '安装 GitHub CLI',
  missingHint: '连接器通过 GitHub CLI（gh）登录。请先安装，然后重新检查。',
  recheck: '重新检查',
  connect: '连接',
  useToken: '使用令牌',
  codeLabel: '一次性代码',
  codeHint: '在 GitHub 上输入此代码以授权 GitHub CLI。',
  copy: '复制',
  copied: '已复制',
  openDevicePage: '打开 github.com/login/device',
  waiting: '等待授权…',
  starting: '正在向 GitHub 请求代码…',
  cancel: '取消',
  tokenLabel: '个人访问令牌',
  tokenHint: '需要 {scopes} 权限范围。令牌由 GitHub CLI 保存，而不是由智能体保存。',
  createToken: '创建令牌',
  save: '保存',
  saving: '正在保存…',
  disconnect: '断开连接',
  disconnectConfirm: '断开 GitHub？智能体将无法再推送或创建拉取请求。',
  disconnecting: '正在断开连接…',
  capabilities: '智能体可以做什么',
  capCommit: '提交并推送你的更改',
  capBranches: '创建分支和拉取请求',
  capRead: '阅读议题和拉取请求',
  failCliMissing: '未安装 GitHub CLI。',
  failLogin: 'GitHub 登录失败：{message}',
  failLoginPlain: 'GitHub 登录失败。',
  failGitSetup: '已登录，但无法将 Git 设置为使用它：{message}',
  failTimeout: '代码已过期。请重新连接以获取新代码。',
  failLogout: 'GitHub 退出登录失败：{message}',
  failUnavailable: '请求未能到达 SQUID。请重试。',
}
