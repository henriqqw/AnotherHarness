/**
 * koffi-backed Win32 reads for root discovery: logical drives with their
 * types (`GetLogicalDrives`, `GetDriveTypeW`, in-memory with no device I/O)
 * and known folders (`SHGetKnownFolderPath`). koffi loads lazily, so
 * non-Windows processes never open Win32 libraries.
 * @module @squidharness/squid-host-directory-picker-browse/win32-places
 */

import type { KnownFolderKind, WindowsDrive } from './places.ts'

interface Guid { Data1: number; Data2: number; Data3: number; Data4: number[] }

interface Win32PlaceBindings {
  getLogicalDrives: () => number
  getDriveType: (root: string) => number
  getKnownFolderPath: (id: Guid, flags: number, token: null, path: [unknown]) => number
  freeTaskMemory: (pointer: unknown) => void
  decodeWide: (pointer: unknown) => string
}

/** `KNOWNFOLDERID` values. */
const KNOWN_FOLDER_IDS: Record<KnownFolderKind, string> = {
  desktop: 'B4BFCC3A-DB2C-424C-B029-7FE99A87C641',
  documents: 'FDD39AD0-238F-46AF-ADB4-6C85480369C7',
  downloads: '374DE290-123F-4565-9164-39C4925E467B',
}

let loaded: Promise<Win32PlaceBindings> | undefined

function bindings(): Promise<Win32PlaceBindings> {
  loaded ??= (async () => {
    const koffi = (await import('koffi')).default
    const kernel32 = koffi.load('kernel32.dll')
    const shell32 = koffi.load('shell32.dll')
    const ole32 = koffi.load('ole32.dll')
    // Registered by name: the SHGetKnownFolderPath declaration below refers to it.
    koffi.struct('SQUID_PLACES_GUID', {
      Data1: 'uint32_t', Data2: 'uint16_t', Data3: 'uint16_t', Data4: koffi.array('uint8_t', 8),
    })
    return {
      getLogicalDrives: kernel32.func('uint32_t __stdcall GetLogicalDrives()') as Win32PlaceBindings['getLogicalDrives'],
      getDriveType: kernel32.func('uint32_t __stdcall GetDriveTypeW(const char16_t *root)') as Win32PlaceBindings['getDriveType'],
      getKnownFolderPath: shell32.func('int32_t __stdcall SHGetKnownFolderPath(const SQUID_PLACES_GUID *id, uint32_t flags, void *token, _Out_ void **path)') as Win32PlaceBindings['getKnownFolderPath'],
      freeTaskMemory: ole32.func('void __stdcall CoTaskMemFree(void *pointer)') as Win32PlaceBindings['freeTaskMemory'],
      decodeWide: pointer => koffi.decode(pointer, 'char16_t', -1) as string,
    }
  })()
  return loaded
}

/**
 * Parse a canonical GUID string into the struct fields Win32 expects.
 * @param text - `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`.
 * @returns the GUID fields.
 */
export function guidFields(text: string): Guid {
  const hex = text.replaceAll('-', '')
  const byte = (index: number): number => parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return {
    Data1: parseInt(hex.slice(0, 8), 16),
    Data2: parseInt(hex.slice(8, 12), 16),
    Data3: parseInt(hex.slice(12, 16), 16),
    Data4: [8, 9, 10, 11, 12, 13, 14, 15].map(byte),
  }
}

/**
 * The logical drives and their Win32 types.
 * @returns one entry per drive letter, in letter order.
 */
export async function windowsDrives(): Promise<WindowsDrive[]> {
  const win32 = await bindings()
  const mask = win32.getLogicalDrives()
  const drives: WindowsDrive[] = []
  for (let index = 0; index < 26; index += 1) {
    if ((mask & (1 << index)) === 0) continue
    const letter = String.fromCharCode(65 + index)
    drives.push({ letter, type: win32.getDriveType(`${letter}:\\`) })
  }
  return drives
}

/**
 * A known folder's current path, following folder redirection.
 * @param kind - the folder.
 * @returns the path, or null when the account has none.
 */
export async function windowsKnownFolder(kind: KnownFolderKind): Promise<string | null> {
  const win32 = await bindings()
  const out: [unknown] = [null]
  const result = win32.getKnownFolderPath(guidFields(KNOWN_FOLDER_IDS[kind]), 0, null, out)
  /* v8 ignore next -- every interactive account has these folders; a failure HRESULT needs a stripped profile */
  if (result !== 0) return null
  try {
    return win32.decodeWide(out[0])
  } finally {
    win32.freeTaskMemory(out[0])
  }
}
