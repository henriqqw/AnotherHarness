/**
 * `sidebarSourceControl` namespace dictionaries, and the namespace's declaration.
 *
 * Group and status names follow VS Code's Source Control view, so a reader who
 * knows that view recognizes every word here.
 */
import type {} from '@squidharness/squid-client-ui-slots'

declare module '@squidharness/squid-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Source Control type name, guide entry, header, groups, statuses, repository states, and the comparison tab. */
    sidebarSourceControl: SidebarSourceControlKey
  }
}

/** Simplified Chinese dictionary and key-set source of truth. */
export const zh = {
  'shortcut.noSession': '请先选择会话',
  'type.label': '源代码管理',
  'guide.title': '源代码管理',
  'guide.description': '查看工作区 git 仓库的更改',
  loading: '正在读取仓库…',
  noWorkspace: '这个会话没有工作区目录。',
  gitMissing: '找不到 git。安装 git 后即可查看更改。',
  notRepository: '此工作区不是 git 仓库。',
  dubious: 'Git 拒绝读取此仓库：{message}',
  failed: '读取仓库失败：{message}',
  clean: '没有更改',
  truncated: '更改太多，只显示了前 {count} 项。',
  refresh: '刷新',
  'head.detached': '分离于 {commit}',
  'head.unborn': '{name}（尚无提交）',
  'sync.ahead': '{count} 个提交待推送到 {upstream}',
  'sync.behind': '{count} 个提交待从 {upstream} 拉取',
  stash: '{count} 个储藏',
  'group.merge': '合并更改',
  'group.index': '暂存的更改',
  'group.workingTree': '更改',
  'group.count': '{count} 项',
  'status.modified': '已修改',
  'status.added': '已添加',
  'status.deleted': '已删除',
  'status.renamed': '已重命名',
  'status.copied': '已复制',
  'status.type-changed': '类型已更改',
  'status.untracked': '未跟踪',
  'status.conflicted': '冲突',
  'title.count': '{label} · {count}',
  'tree.label': '源代码管理更改',
  'group.label': '{group}，{count} 项',
  'folder.label': '文件夹 {folder}，{count} 项',
  'row.openChanges': '打开更改',
  'row.copyPath': '复制路径',
  'row.renamedArrow': '← {path}',
  'view.tree': '以树形式查看',
  'view.list': '以列表形式查看',
  'row.label': '{file}，{status}，{group}',
  'row.renamedFrom': '原为 {path}',
  'row.submodule': '子模块',
  'row.openFile': '打开文件',
  'diff.title': '{file}（{side}）',
  'diff.side.working-tree': '工作树',
  'diff.side.index': '索引',
  'diff.side.merge': '合并',
  'diff.split': '并排',
  'diff.unified': '内联',
  'diff.wrap': '自动换行',
  'diff.openFile': '打开文件',
  'diff.invalid': '这不是源代码管理的比较地址。',
} satisfies Record<string, string>

/** One key of the namespace. */
export type SidebarSourceControlKey = keyof typeof zh

/** English dictionary. */
export const en = {
  'shortcut.noSession': 'Select a session first',
  'type.label': 'Source Control',
  'guide.title': 'Source Control',
  'guide.description': 'See the changes in the workspace’s git repository',
  loading: 'Reading the repository…',
  noWorkspace: 'This session has no workspace directory.',
  gitMissing: 'Git was not found. Install git to see changes.',
  notRepository: 'This workspace is not a git repository.',
  dubious: 'Git refused to read this repository: {message}',
  failed: 'Could not read the repository: {message}',
  clean: 'No changes',
  truncated: 'Too many changes; showing the first {count}.',
  refresh: 'Refresh',
  'head.detached': 'Detached at {commit}',
  'head.unborn': '{name} (no commits yet)',
  'sync.ahead': '{count} commits to push to {upstream}',
  'sync.behind': '{count} commits to pull from {upstream}',
  stash: '{count} stashes',
  'group.merge': 'Merge Changes',
  'group.index': 'Staged Changes',
  'group.workingTree': 'Changes',
  'group.count': '{count} items',
  'status.modified': 'Modified',
  'status.added': 'Added',
  'status.deleted': 'Deleted',
  'status.renamed': 'Renamed',
  'status.copied': 'Copied',
  'status.type-changed': 'Type changed',
  'status.untracked': 'Untracked',
  'status.conflicted': 'Conflict',
  'title.count': '{label} · {count}',
  'tree.label': 'Source Control changes',
  'group.label': '{group}, {count} changes',
  'folder.label': 'Folder {folder}, {count} changes',
  'row.openChanges': 'Open Changes',
  'row.copyPath': 'Copy Path',
  'row.renamedArrow': '← {path}',
  'view.tree': 'View as Tree',
  'view.list': 'View as List',
  'row.label': '{file}, {status}, {group}',
  'row.renamedFrom': 'Renamed from {path}',
  'row.submodule': 'Submodule',
  'row.openFile': 'Open File',
  'diff.title': '{file} ({side})',
  'diff.side.working-tree': 'Working Tree',
  'diff.side.index': 'Index',
  'diff.side.merge': 'Merge',
  'diff.split': 'Side by side',
  'diff.unified': 'Inline',
  'diff.wrap': 'Wrap lines',
  'diff.openFile': 'Open File',
  'diff.invalid': 'This is not a Source Control comparison address.',
} satisfies Record<SidebarSourceControlKey, string>
