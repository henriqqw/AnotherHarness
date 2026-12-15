/** WSL fact parsers (spec workspace/0002 AC-1, AC-2). */

import { describe, expect, it } from 'vitest'
import {
  DEFAULT_AUTOMOUNT_ROOT, isDockerUtilityDistribution, parseAutomountRoot, parseDrvfsMounts, parseWslDefault, parseWslNames,
} from '../src/wsl.ts'

describe('WSL parsers', () => {
  it('AC-1: reads distribution names and the default from UTF-16 and UTF-8 output', () => {
    const utf16 = `\uFEFF${Array.from('Ubuntu\r\ndocker-desktop\r\n', char => `${char}\u0000`).join('')}`
    expect(parseWslNames(utf16)).toEqual(['Ubuntu', 'docker-desktop'])
    expect(parseWslNames('\n  Debian  \n')).toEqual(['Debian'])
    expect(parseWslDefault('  NOME  ESTADO  VERSÃO\n  Debian  Parado  2\n* Ubuntu  Executando  2\n')).toBe('Ubuntu')
    expect(parseWslDefault('  Debian  Stopped  2\n')).toBeUndefined()
    expect(isDockerUtilityDistribution('docker-desktop-data')).toBe(true)
    expect(isDockerUtilityDistribution('Ubuntu')).toBe(false)
  })

  it('AC-2: reads drvfs mounts from WSL 1, WSL 2 9p, and escaped mount points', () => {
    const mounts = [
      'none / ext4 rw 0 0',
      'C:\\134 /mnt/c 9p rw,aname=drvfs;path=C:\\;uid=1 0 0',
      'C:\\134 /mnt/c-again 9p rw,aname=drvfs;path=C:\\ 0 0',
      'D: /mnt/d drvfs rw 0 0',
      'drvfsE /win/e virtiofs rw,aname=drvfs 0 0',
      'share /mnt/with\\040space drvfs rw 0 0',
      'other /mnt/x 9p rw,aname=drivers 0 0',
      '',
    ].join('\n')
    expect(parseDrvfsMounts(mounts)).toEqual([
      { letter: 'C', mountPoint: '/mnt/c' },
      { letter: 'D', mountPoint: '/mnt/d' },
      { letter: 'E', mountPoint: '/win/e' },
    ])
    expect(parseDrvfsMounts('x /mnt/f drvfs rw 0 0')).toEqual([{ letter: 'F', mountPoint: '/mnt/f' }])
  })

  it('AC-2: reads the automount root from wsl.conf', () => {
    expect(parseAutomountRoot(null)).toBe(DEFAULT_AUTOMOUNT_ROOT)
    expect(parseAutomountRoot('[automount]\nroot = "/win" # comment\n')).toBe('/win/')
    expect(parseAutomountRoot('[boot]\nroot=/nope/\n[automount]\nenabled=true\nroot=/drives/\n')).toBe('/drives/')
    expect(parseAutomountRoot('[automount]\nroot=relative\n')).toBe(DEFAULT_AUTOMOUNT_ROOT)
  })
})
