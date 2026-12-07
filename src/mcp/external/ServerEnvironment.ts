/**
 * ServerEnvironment - the environment an external stdio MCP server starts with.
 *
 * A VS Code started from the desktop often has a PATH without the directories where version-managed Ruby tools are
 * installed. A server that runs `rails-ai-context` by name then cannot find it, and it fails only when the tool runs.
 * The directories below are therefore appended to the host PATH. They are appended, never put first, so a system tool
 * of the same name still wins. They are the directories RubyCommand already checks.
 *
 * A PATH the user sets in `env` replaces this entirely. Windows is left unchanged, because these are POSIX locations.
 *
 * vscode-free.
 */

import * as path from 'path'

/** Relative to the home directory: rbenv and asdf shims (they pick the project's Ruby), their own bin directories, RVM and pip or gem user installs. */
const HOME_BIN_DIRS = ['.rbenv/shims', '.rbenv/bin', '.asdf/shims', '.asdf/bin', '.rvm/bin', '.local/bin'] as const
/** Absolute directories that Homebrew and most Unix installs use. */
const SYSTEM_BIN_DIRS = ['/usr/local/bin', '/opt/homebrew/bin'] as const

export interface ServerEnvironmentInput {
  /** The MCP SDK's default environment: the host's PATH, HOME and a few system variables. */
  base: Readonly<Record<string, string>>
  /** The `env` values the user configured for this server. */
  configured: Readonly<Record<string, string>>
  home: string | undefined
  platform: string
}

/** The full environment for one server process. Pure: nothing is read from the host here. */
export function serverEnvironment(input: ServerEnvironmentInput): Record<string, string> {
  const env: Record<string, string> = { ...input.base, ...input.configured }
  if (input.platform === 'win32' || 'PATH' in input.configured) {return env}
  const home = input.home
  const homeDirs = home ? HOME_BIN_DIRS.map(dir => path.posix.join(home, dir)) : []
  env.PATH = appendMissing(input.base.PATH ?? '', [...homeDirs, ...SYSTEM_BIN_DIRS])
  return env
}

/** The host's entries in their original order, then each candidate that is not already present. */
function appendMissing(pathValue: string, candidates: readonly string[]): string {
  const entries = pathValue.split(':').filter(Boolean)
  for (const dir of candidates) {
    if (!entries.includes(dir)) {entries.push(dir)}
  }
  return entries.join(':')
}
