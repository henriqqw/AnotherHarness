/**
 * Browser half of the browse directory-picker backend: fills ui-workspace's
 * two directory-flow holes with the in-app Select Workspace Directory dialog
 * (figma `Harness` 813-23126 family), driving the node half's
 * `directoryPicker/list`, `directoryPicker/places`, and
 * `directoryPicker/createDirectory` primitives.
 * Mounting this package therefore composes both sides of the browse
 * interaction with one cordis.yml row; no client code branches on a
 * capability kind. The dialog's copy is locale-registered here — the flow
 * package owns its own strings.
 */
import type { Context as ClientContext } from '@squidharness/cordis'
// Type-only: pulls the SlotMap merge declaring the directory-flow holes.
import type {} from '@squidharness/squid-client-ui-workspace/client'
// Type-only: pulls the SlotRegistry service merge (ctx.slots).
import type {} from '@squidharness/squid-client-ui-renderer/client'
import type { LocationMemory } from './DirectoryBrowser.tsx'
import type { BrowseFlowInjected } from './flow.ts'
import { BrowseDirectoryFlow } from './flow.ts'

/** Locale namespace owning the browser dialog's copy. */
const LOCALE_NS = 'directory-browser'

/** Required services (cordis fiber inject): the slot registry, workspace UI service, and locale. */
export const inject = ['slots', 'uiWorkspace', 'locale']

/**
 * Client plugin body: register the dialog's dictionaries and the browse flow
 * into both directory-flow holes through `slots.inject()` because the
 * ui-workspace entries may activate later or replace their declarations.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => {
    // The two dictionaries land as a unit: if the second registration hits a
    // rival owner of the namespace, the first rolls back before the throw —
    // a failed activation must not squat the namespace's other locale.
    const disposers: (() => void)[] = []
    const dictionaries: [locale: string, dict: Record<string, string>][] = [
      ['zh', {
        'browser.title': '选择工作区目录',
        'browser.home': '主目录',
        'browser.newFolder': '新建文件夹',
        'browser.folderName': '文件夹名称',
        'browser.createIn': '在"{name}"中新建文件夹',
        'browser.untitledFolder': '未命名文件夹',
        'browser.create': '创建',
        'browser.cancel': '取消',
        'browser.open': '打开',
        'browser.editPath': '编辑路径',
        'browser.loading': '加载中…',
        'browser.truncated': '文件夹过多，仅显示开头部分。',
        'browser.showHidden': '显示隐藏文件',
        'browser.back': '后退',
        'browser.forward': '前进',
        'browser.up': '上一级',
        'browser.path': '路径',
        'browser.filter': '筛选文件夹',
        'browser.folders': '文件夹',
        'browser.sidebar': '位置',
        'browser.group.places': '常用位置',
        'browser.group.locations': '设备和驱动器',
        'browser.group.wsl': 'WSL',
        'browser.group.recent': '最近的工作区',
        'browser.place.desktop': '桌面',
        'browser.place.documents': '文档',
        'browser.place.downloads': '下载',
        'browser.place.root': '文件系统',
        'browser.place.drive': '本地磁盘 ({name})',
        'browser.place.networkDrive': '网络驱动器 ({name})',
        'browser.place.thisDistribution': '当前发行版',
        'browser.status.stopped': '已停止',
        'browser.status.unavailable': '不可用',
        'browser.wslNote': '在 WSL 内部无法访问其他 WSL 发行版。',
        'browser.empty': '此文件夹为空。',
        'browser.noMatch': '没有与"{filter}"匹配的文件夹。',
        'browser.error.timeout': '{path} 没有响应。请检查它是否已连接，然后重试。',
        'browser.error.otherDistribution': '在 WSL 内部无法访问其他 WSL 发行版。',
        'browser.error.windowsPath': '此主机无法打开 Windows 路径。',
        'browser.error.posixPath': '此主机没有可用于 POSIX 路径的 WSL 发行版。',
      }],
      ['en', {
        'browser.title': 'Select Workspace Directory',
        'browser.home': 'Home',
        'browser.newFolder': 'New folder',
        'browser.folderName': 'Folder name',
        'browser.createIn': 'New folder in "{name}"',
        'browser.untitledFolder': 'Untitled folder',
        'browser.create': 'Create',
        'browser.cancel': 'Cancel',
        'browser.open': 'Open',
        'browser.editPath': 'Edit path',
        'browser.loading': 'Loading…',
        'browser.truncated': 'Too many folders to list; only the beginning is shown.',
        'browser.showHidden': 'Show hidden files',
        'browser.back': 'Back',
        'browser.forward': 'Forward',
        'browser.up': 'Up',
        'browser.path': 'Path',
        'browser.filter': 'Filter folders',
        'browser.folders': 'Folders',
        'browser.sidebar': 'Places',
        'browser.group.places': 'Places',
        'browser.group.locations': 'Locations',
        'browser.group.wsl': 'WSL',
        'browser.group.recent': 'Recent',
        'browser.place.desktop': 'Desktop',
        'browser.place.documents': 'Documents',
        'browser.place.downloads': 'Downloads',
        'browser.place.root': 'File system',
        'browser.place.drive': 'Local Disk ({name})',
        'browser.place.networkDrive': 'Network Drive ({name})',
        'browser.place.thisDistribution': 'This distribution',
        'browser.status.stopped': 'Stopped',
        'browser.status.unavailable': 'Unavailable',
        'browser.wslNote': "Other WSL distributions can't be reached from inside WSL.",
        'browser.empty': 'This folder is empty.',
        'browser.noMatch': 'No folders match "{filter}".',
        'browser.error.timeout': "{path} didn't respond. Check that it's connected and try again.",
        'browser.error.otherDistribution': "Other WSL distributions can't be reached from inside WSL.",
        'browser.error.windowsPath': "This Host can't open Windows paths.",
        'browser.error.posixPath': 'This Host has no WSL distribution for POSIX paths.',
      }],
    ]
    try {
      for (const [locale, dict] of dictionaries) disposers.push(ctx.locale.register(LOCALE_NS, locale, dict))
    } catch (error) {
      for (const dispose of disposers.reverse()) dispose()
      throw error
    }
    return () => { for (const dispose of disposers) dispose() }
  }, 'directory-picker-browse: dialog dictionaries')

  // One location for both holes, kept while this plugin lives (the page).
  const memory: LocationMemory = { last: undefined }
  const injected = (): BrowseFlowInjected => ({
    listDirectory: (path, signal) => ctx.uiWorkspace.listDirectory(path, signal),
    listPlaces: signal => ctx.uiWorkspace.listPlaces(signal),
    memory,
    createDirectory: (path, name) => ctx.uiWorkspace.createDirectory(path, name),
    t: ctx.locale.bind(LOCALE_NS),
  })
  // Both declaration lifetimes must be live before the pair installs; the
  // generator makes the two registrations one transactional effect. The
  // outer/inner nesting order is arbitrary; neither hole has precedence.
  ctx.slots.inject('conversation.hero.workspace.directoryFlow', () =>
    ctx.slots.inject('sidebar.workspaces.directoryFlow', function* () {
      yield ctx.slots.register({
        name: 'conversation.hero.workspace.directoryFlow', inject: injected,
      }, BrowseDirectoryFlow)
      yield ctx.slots.register({
        name: 'sidebar.workspaces.directoryFlow', inject: injected,
      }, BrowseDirectoryFlow)
    }))
}
