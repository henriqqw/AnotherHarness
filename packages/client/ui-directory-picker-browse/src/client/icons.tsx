/**
 * The dialog's own colored artwork, in the file-explorer vocabulary: a
 * folder whose tint and emblem follow well-known folder names (as editor icon
 * themes do), and one glyph per sidebar place kind. Flat fills at 16 px on a
 * 16-unit grid; mid-tone colors that read on both the light and dark theme.
 * Decorative only: every icon is aria-hidden beside its visible label.
 */
import type { ReactElement } from 'react'
import type { DirectoryPlaceKind } from '@squidharness/squid-api-remotes/client'

/** Size and placement shared by every glyph. */
interface GlyphProps {
  /** Square edge in px (default 16). */
  size?: number | undefined
  /** Layout class from the caller. */
  className?: string | undefined
}

function Svg({ size = 16, className, children }: GlyphProps & { children: ReactElement | ReactElement[] }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" className={className}>
      {children}
    </svg>
  )
}

/** Emblems drawn on a folder's front face. */
export type FolderEmblem = 'code' | 'check' | 'lines' | 'box' | 'branch' | 'gear' | 'image' | 'play' | 'stack' | 'none'

/** One folder treatment: back panel, front face, and emblem. */
export interface FolderTone {
  /** Back panel and tab. */
  back: string
  /** Front face. */
  front: string
  /** Emblem on the front face. */
  emblem: FolderEmblem
}

const PLAIN: FolderTone = { back: '#D9A23A', front: '#F4C55B', emblem: 'none' }
const HIDDEN: FolderTone = { back: '#8D96A0', front: '#B3BAC2', emblem: 'none' }

const tone = (back: string, front: string, emblem: FolderEmblem): FolderTone => ({ back, front, emblem })

/** Well-known folder names, lower-cased, to their treatment. */
const NAMED: ReadonlyMap<string, FolderTone> = new Map(Object.entries({
  ...Object.fromEntries(['src', 'source', 'sources', 'app', 'apps', 'lib', 'libs', 'packages', 'pkg', 'internal', 'cmd']
    .map(name => [name, tone('#3C9A5F', '#5CC283', 'code')])),
  ...Object.fromEntries(['test', 'tests', '__tests__', 'spec', 'specs', 'e2e', 'fixtures', '__snapshots__', 'snapshots']
    .map(name => [name, tone('#1F9A92', '#3CC2B8', 'check')])),
  ...Object.fromEntries(['docs', 'doc', 'documentation', 'wiki', 'notes']
    .map(name => [name, tone('#3F7FD0', '#62A0EA', 'lines')])),
  ...Object.fromEntries(['node_modules', 'vendor', '.venv', 'venv', '.pnpm-store', 'third_party', 'deps']
    .map(name => [name, tone('#6E8F3A', '#93B85A', 'box')])),
  ...Object.fromEntries(['.git', '.svn', '.hg']
    .map(name => [name, tone('#D2532F', '#F0744F', 'branch')])),
  ...Object.fromEntries(['.github', '.gitlab', '.circleci', '.husky', '.devcontainer', '.claude', '.agents', '.vscode', '.idea', '.config', 'config', 'configs', 'settings', '.cargo']
    .map(name => [name, tone('#6A6FD0', '#8F93EA', 'gear')])),
  ...Object.fromEntries(['public', 'assets', 'static', 'images', 'img', 'icons', 'media', 'fonts', 'res', 'resources']
    .map(name => [name, tone('#C9832B', '#EBA54A', 'image')])),
  ...Object.fromEntries(['dist', 'build', 'out', 'output', 'target', 'bin', 'obj', 'lib-cjs', 'coverage', '.next', '.turbo', '.cache']
    .map(name => [name, tone('#8A6BB8', '#A98BD6', 'stack')])),
  ...Object.fromEntries(['scripts', 'script', 'tools', 'tasks', 'hooks', '.bin']
    .map(name => [name, tone('#C76A2A', '#E98B48', 'play')])),
  ...Object.fromEntries(['components', 'ui', 'views', 'pages', 'routes', 'widgets']
    .map(name => [name, tone('#2A8FB8', '#4DB1DA', 'code')])),
}))

/**
 * The treatment a folder name gets.
 * @param name - the folder's base name.
 * @param hidden - whether the Host flags it hidden.
 * @returns the named treatment, the muted one for other hidden folders, else the plain one.
 */
export function folderTone(name: string, hidden: boolean): FolderTone {
  return NAMED.get(name.toLowerCase()) ?? (hidden ? HIDDEN : PLAIN)
}

function Emblem({ emblem, y }: { emblem: FolderEmblem; y: number }): ReactElement | null {
  const stroke = { stroke: '#FFFFFF', strokeWidth: 1.1, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' }
  switch (emblem) {
    case 'code':
      return <path d={`M6.6 ${y - 1.6}L5 ${y}l1.6 1.6M9.4 ${y - 1.6}L11 ${y}l-1.6 1.6`} {...stroke} />
    case 'check':
      return <path d={`M5.6 ${y}l1.6 1.5 3.2-3.1`} {...stroke} />
    case 'lines':
      return <path d={`M5.5 ${y - 1.4}h5M5.5 ${y}h5M5.5 ${y + 1.4}h3`} {...stroke} />
    case 'box':
      return <path d={`M8 ${y - 2}l2.4 1.2v2.6L8 ${y + 2}l-2.4-1.2v-2.6zM5.6 ${y - 0.8}L8 ${y + 0.4}l2.4-1.2M8 ${y + 0.4}V${y + 2}`} {...stroke} />
    case 'branch':
      return (
        <g {...stroke}>
          <circle cx="6.2" cy={y - 1.5} r=".8" />
          <circle cx="6.2" cy={y + 1.7} r=".8" />
          <circle cx="9.8" cy={y - 0.6} r=".8" />
          <path d={`M6.2 ${y - 0.7}v1.6M9.8 ${y + 0.2}c0 1-1.2 1.2-3 1.4`} />
        </g>
      )
    case 'gear':
      return (
        <g {...stroke}>
          <circle cx="8" cy={y} r="1.1" />
          <path d={`M8 ${y - 2.4}v.8M8 ${y + 1.6}v.8M5.6 ${y}h.8M9.6 ${y}h.8M6.3 ${y - 1.7}l.6.6M9.1 ${y + 1.1}l.6.6M6.3 ${y + 1.7}l.6-.6M9.1 ${y - 1.1}l.6-.6`} />
        </g>
      )
    case 'image':
      return <path d={`M5.3 ${y + 1.8}l1.9-2.2 1.3 1.4 1-1 1.2 1.8zM9.6 ${y - 1.2}h.01`} {...stroke} />
    case 'play':
      return <path d={`M6.6 ${y - 1.9}v3.8L9.8 ${y}z`} {...stroke} />
    case 'stack':
      return <path d={`M8 ${y - 2}l2.6 1.2L8 ${y + 0.4}l-2.6-1.2zM5.4 ${y + 0.4}L8 ${y + 1.6}l2.6-1.2`} {...stroke} />
    case 'none':
      return null
    /* v8 ignore next 2 -- closed-union backstop */
    default:
      return null
  }
}

/**
 * A folder, tinted and emblazoned by name; the open variant marks the selection.
 * @param props - the folder's name, hidden flag, open state, and layout.
 * @returns the glyph.
 */
export function FolderGlyph(
  { name, hidden = false, open = false, size, className }: GlyphProps & { name: string; hidden?: boolean; open?: boolean },
): ReactElement {
  const { back, front, emblem } = folderTone(name, hidden)
  return (
    <Svg size={size} className={className}>
      <path d="M1.5 3.5A1 1 0 0 1 2.5 2.5h3.6l1.5 1.5h5.9a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill={back} />
      {open
        ? <path d="M2.9 6.5A1 1 0 0 1 3.9 5.8h10.3a.8.8 0 0 1 .77 1l-1.5 5.95a1 1 0 0 1-.97.75H2.1a.6.6 0 0 1-.58-.75z" fill={front} />
        : <path d="M1.5 6a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z" fill={front} />}
      <Emblem emblem={emblem} y={open ? 10 : 9.6} />
    </Svg>
  )
}

/** A folder with a plus badge: the New folder action. */
export function NewFolderGlyph({ size, className }: GlyphProps): ReactElement {
  return (
    <Svg size={size} className={className}>
      <path d="M1.5 3.5A1 1 0 0 1 2.5 2.5h3.6l1.5 1.5h5.9a1 1 0 0 1 1 1v2.2A4 4 0 0 0 8.3 13.5H2.5a1 1 0 0 1-1-1z" fill="#F4C55B" />
      <circle cx="12" cy="11.5" r="3.2" fill="#3C9A5F" />
      <path d="M12 9.9v3.2M10.4 11.5h3.2" stroke="#FFFFFF" strokeWidth="1.2" strokeLinecap="round" />
    </Svg>
  )
}

function HomeGlyph(props: GlyphProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M2.5 7.6L8 2.8l5.5 4.8V13a.8.8 0 0 1-.8.8H3.3a.8.8 0 0 1-.8-.8z" fill="#5B8DEF" />
      <path d="M1.6 8.1L8 2.5l6.4 5.6" stroke="#2F5FC4" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="6.6" y="9.4" width="2.8" height="4.4" rx=".5" fill="#FFFFFF" />
    </Svg>
  )
}

function DesktopGlyph(props: GlyphProps): ReactElement {
  return (
    <Svg {...props}>
      <rect x="1.5" y="2.5" width="13" height="8.8" rx="1.2" fill="#2F8FCF" />
      <rect x="2.7" y="3.7" width="10.6" height="6.4" rx=".5" fill="#7CC4F2" />
      <path d="M6.3 11.3l-.5 2.2h4.4l-.5-2.2z" fill="#6F7B88" />
      <path d="M4.6 13.6h6.8" stroke="#6F7B88" strokeWidth="1.2" strokeLinecap="round" />
    </Svg>
  )
}

function DocumentsGlyph(props: GlyphProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M3.5 2.3a.8.8 0 0 1 .8-.8h5.3l3 3v8.9a.8.8 0 0 1-.8.8H4.3a.8.8 0 0 1-.8-.8z" fill="#E9EEF4" stroke="#7C8C9E" strokeWidth=".9" />
      <path d="M9.6 1.5v2.7a.3.3 0 0 0 .3.3h2.7" fill="#C5D0DC" stroke="#7C8C9E" strokeWidth=".9" strokeLinejoin="round" />
      <path d="M5.5 7.5h5M5.5 9.5h5M5.5 11.5h3.2" stroke="#3F7FD0" strokeWidth="1.1" strokeLinecap="round" />
    </Svg>
  )
}

function DownloadsGlyph(props: GlyphProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M2 10.5v2.2a.8.8 0 0 0 .8.8h10.4a.8.8 0 0 0 .8-.8v-2.2" stroke="#6F7B88" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M8 1.8v7.6" stroke="#2FA65B" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M4.8 6.6L8 9.8l3.2-3.2" stroke="#2FA65B" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

/** A drive slab with its activity light; `mark` draws the root slash or the system flag. */
function DriveBody({ fill, rim, light, mark }: { fill: string; rim: string; light: string; mark?: 'slash' | 'system' | undefined }): ReactElement {
  return (
    <>
      <path d="M2.3 5.2l1.3-2.1a1 1 0 0 1 .85-.47h7.1a1 1 0 0 1 .85.47l1.3 2.1" fill={rim} />
      <rect x="1.5" y="5" width="13" height="6.8" rx="1.3" fill={fill} />
      <path d="M3.4 9.6h5.4" stroke="#FFFFFF" strokeOpacity=".55" strokeWidth="1" strokeLinecap="round" />
      <circle cx="12" cy="9.6" r=".9" fill={light} />
      {mark === 'slash' && <path d="M7.4 5.9l-1.3 2.6" stroke="#FFFFFF" strokeWidth="1.1" strokeLinecap="round" />}
      {mark === 'system' && (
        <g fill="#5BB4F2">
          <rect x="3.3" y="6.1" width="1.3" height="1.3" rx=".2" />
          <rect x="4.9" y="6.1" width="1.3" height="1.3" rx=".2" />
        </g>
      )}
    </>
  )
}

function DriveGlyph({ system = false, ...props }: GlyphProps & { system?: boolean }): ReactElement {
  return (
    <Svg {...props}>
      <DriveBody fill="#6F7B88" rim="#A8B2BD" light="#47D16C" mark={system ? 'system' : undefined} />
    </Svg>
  )
}

function RootGlyph(props: GlyphProps): ReactElement {
  return (
    <Svg {...props}>
      <DriveBody fill="#56616D" rim="#98A3AE" light="#47D16C" mark="slash" />
    </Svg>
  )
}

function NetworkDriveGlyph(props: GlyphProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M2.3 3.6l1.1-1.6a1 1 0 0 1 .82-.42h7.55a1 1 0 0 1 .82.42l1.1 1.6" fill="#A8B2BD" />
      <rect x="1.5" y="3.5" width="13" height="5.6" rx="1.2" fill="#6F7B88" />
      <circle cx="12" cy="6.3" r=".85" fill="#5BB4F2" />
      <path d="M8 9.1v2.6M3 13.2h10" stroke="#3F7FD0" strokeWidth="1.2" strokeLinecap="round" />
      <rect x="6.6" y="11.6" width="2.8" height="2.6" rx=".5" fill="#3F7FD0" />
    </Svg>
  )
}

function VolumeGlyph(props: GlyphProps): ReactElement {
  return (
    <Svg {...props}>
      <rect x="3.5" y="1.5" width="9" height="13" rx="2" fill="#E08A3C" />
      <rect x="5" y="3" width="6" height="7.5" rx="1" fill="#F7B675" />
      <circle cx="8" cy="12.4" r=".9" fill="#FFFFFF" />
    </Svg>
  )
}

/** A penguin silhouette, the conventional mark for a Linux system. */
function DistributionGlyph(props: GlyphProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M8 1.3c-2 0-3.1 1.7-3.1 3.7 0 1-.4 1.8-1 2.7-.7 1.1-1.3 2.4-1.1 3.8.2 1.4 1.6 2.6 5.2 2.6s5-1.2 5.2-2.6c.2-1.4-.4-2.7-1.1-3.8-.6-.9-1-1.7-1-2.7 0-2-1.1-3.7-3.1-3.7z" fill="#2B3038" stroke="#C9CED6" strokeWidth=".7" />
      <path d="M8 6.6c-1.6 0-2.7 1.9-2.7 4 0 1.7 1.2 2.5 2.7 2.5s2.7-.8 2.7-2.5c0-2.1-1.1-4-2.7-4z" fill="#F4F1EA" />
      <circle cx="7" cy="4.3" r=".55" fill="#FFFFFF" />
      <circle cx="9" cy="4.3" r=".55" fill="#FFFFFF" />
      <path d="M6.9 5.3L8 6.2l1.1-.9z" fill="#F2B233" />
      <path d="M3.6 13.6c.3-.9 1.3-1.3 2.2-1.1l.6 1.5c-.9.6-2 .4-2.8-.4zM12.4 13.6c-.3-.9-1.3-1.3-2.2-1.1l-.6 1.5c.9.6 2 .4 2.8-.4z" fill="#F2B233" />
    </Svg>
  )
}

/** A workspace folder with a clock: the Recent group. */
export function RecentGlyph({ size, className }: GlyphProps): ReactElement {
  return (
    <Svg size={size} className={className}>
      <path d="M1.5 3.5A1 1 0 0 1 2.5 2.5h3.6l1.5 1.5h5.9a1 1 0 0 1 1 1v2.2A4 4 0 0 0 8.3 13.5H2.5a1 1 0 0 1-1-1z" fill="#F4C55B" />
      <circle cx="11.8" cy="11.3" r="3.4" fill="#5B8DEF" />
      <path d="M11.8 9.6v1.9l1.2.8" stroke="#FFFFFF" strokeWidth="1.1" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

/**
 * The glyph for one sidebar place.
 * @param props - the place kind, whether the drive holds the account's home, and layout.
 * @returns the glyph.
 */
export function PlaceGlyph(
  { kind, system = false, size, className }: GlyphProps & { kind: DirectoryPlaceKind; system?: boolean },
): ReactElement {
  const layout = { size, className }
  switch (kind) {
    case 'home': return <HomeGlyph {...layout} />
    case 'desktop': return <DesktopGlyph {...layout} />
    case 'documents': return <DocumentsGlyph {...layout} />
    case 'downloads': return <DownloadsGlyph {...layout} />
    case 'root': return <RootGlyph {...layout} />
    case 'drive': return <DriveGlyph {...layout} system={system} />
    case 'network-drive': return <NetworkDriveGlyph {...layout} />
    case 'volume': return <VolumeGlyph {...layout} />
    case 'wsl-distribution': return <DistributionGlyph {...layout} />
    /* v8 ignore next 2 -- closed-union backstop */
    default: return <FolderGlyph name="" {...layout} />
  }
}
