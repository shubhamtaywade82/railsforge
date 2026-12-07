import { describe, it, expect } from 'vitest'
import * as path from 'path'
import { editorHostEnvironment, serverEnvironment } from '../src/mcp/external/ServerEnvironment'

const HOME = '/home/user'
const HOST_PATH = '/usr/bin:/bin'
const base = { PATH: HOST_PATH, HOME }

function entriesOf(env: Record<string, string>): string[] {
  return env.PATH.split(':')
}

describe('serverEnvironment: the PATH a server starts with', () => {
  it('appends the user bin directories after the host PATH, so a system tool of the same name still wins', () => {
    const entries = entriesOf(serverEnvironment({ base, configured: {}, home: HOME, platform: 'linux' }))
    expect(entries.slice(0, 2)).toEqual(['/usr/bin', '/bin'])
    expect(entries).toEqual(expect.arrayContaining([
      path.posix.join(HOME, '.rbenv/shims'),
      path.posix.join(HOME, '.local/bin'),
      '/usr/local/bin',
      '/opt/homebrew/bin',
    ]))
  })

  it('does not repeat a directory the host PATH already has', () => {
    const local = path.posix.join(HOME, '.local/bin')
    const env = serverEnvironment({ base: { PATH: `/usr/bin:${local}` }, configured: {}, home: HOME, platform: 'linux' })
    expect(entriesOf(env).filter(dir => dir === local)).toHaveLength(1)
  })

  it('keeps a host PATH entry that is repeated, because it is the host\'s own', () => {
    const env = serverEnvironment({ base: { PATH: '/usr/bin:/usr/bin' }, configured: {}, home: undefined, platform: 'linux' })
    expect(entriesOf(env).slice(0, 2)).toEqual(['/usr/bin', '/usr/bin'])
  })

  it('uses a PATH the user sets in env exactly, with nothing appended', () => {
    const env = serverEnvironment({ base, configured: { PATH: '/opt/tools/bin' }, home: HOME, platform: 'linux' })
    expect(env.PATH).toBe('/opt/tools/bin')
  })

  it('leaves Windows unchanged', () => {
    const env = serverEnvironment({ base: { PATH: 'C:\\Windows' }, configured: {}, home: 'C:\\Users\\u', platform: 'win32' })
    expect(env.PATH).toBe('C:\\Windows')
  })

  it('adds only the system directories when the home directory is unknown', () => {
    const env = serverEnvironment({ base: { PATH: HOST_PATH }, configured: {}, home: undefined, platform: 'linux' })
    expect(entriesOf(env)).toEqual(['/usr/bin', '/bin', '/usr/local/bin', '/opt/homebrew/bin'])
  })

  it('starts from an empty PATH when the host has none', () => {
    const env = serverEnvironment({ base: {}, configured: {}, home: undefined, platform: 'linux' })
    expect(entriesOf(env)).toEqual(['/usr/local/bin', '/opt/homebrew/bin'])
  })

  it('keeps the other base variables and the configured ones, with configured values winning', () => {
    const env = serverEnvironment({
      base: { PATH: HOST_PATH, HOME, LOGNAME: 'u', TERM: 'xterm' },
      configured: { RFE_MCP_TIMEOUT_MS: '45000', TERM: 'dumb' },
      home: HOME,
      platform: 'linux',
    })
    expect(env).toMatchObject({ HOME, LOGNAME: 'u', RFE_MCP_TIMEOUT_MS: '45000', TERM: 'dumb' })
  })

  it('does not change the inputs', () => {
    const base2 = { PATH: HOST_PATH }
    serverEnvironment({ base: base2, configured: {}, home: HOME, platform: 'linux' })
    expect(base2).toEqual({ PATH: HOST_PATH })
  })
})

describe('editorHostEnvironment: what an editor definition takes from the host', () => {
  it('passes on the host PATH only, so no other host variable is copied', () => {
    const host = editorHostEnvironment('/usr/bin:/bin', HOME, 'linux')
    expect(host).toEqual({ base: { PATH: '/usr/bin:/bin' }, home: HOME, platform: 'linux' })
  })

  it('passes on no PATH when the host has none, and still reports the home directory', () => {
    expect(editorHostEnvironment(undefined, HOME, 'linux')).toEqual({ base: {}, home: HOME, platform: 'linux' })
  })
})
