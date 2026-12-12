/** Variables a sandbox inherits from the server; the rest, secrets among them, stay outside. */
const PASSED_ENV = [
  'PATH',
  'LANG',
  'LANGUAGE',
  'TZ',
  'TERM',
  'COLORTERM',
  'EDITOR',
  'VISUAL',
  'PAGER',
  'NVM_DIR',
  'NVM_BIN',
  'NVM_INC',

  'RUSTUP_HOME',
  'GOROOT',
  'JAVA_HOME',
]

/** What a process on the host keeps besides: the account, its session folders, Claude's config. */
const HOST_ENV = [
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'XDG_RUNTIME_DIR',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'CLAUDE_CONFIG_DIR',
]

type Source = Readonly<Record<string, string | undefined>>

function picked(source: Source, names: readonly string[]): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && (names.includes(key) || key.startsWith('LC_'))) {
      env[key] = value
    }
  }
  return env
}

/** The variables of the server's environment a sandbox starts from. */
export const sandboxPassedEnv = (source: Source) => picked(source, PASSED_ENV)

/** The variables of the server's environment an agent's process on the host starts from. */
export const hostPassedEnv = (source: Source) => picked(source, [...PASSED_ENV, ...HOST_ENV])
