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

/**
 * What Claude Code itself reads from its environment on the host, besides the account's: the
 * network's proxy and CA settings, its own login token and its model, gateway, Bedrock and
 * Vertex settings, none of them a value Seti holds. Claude Code passes its environment on to the
 * MCP servers it starts but leaves out CLAUDE_CODE_OAUTH_TOKEN, so that token reaches no server.
 */
const RUNTIME_ENV = [
  'HTTPS_PROXY',
  'HTTP_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'https_proxy',
  'http_proxy',
  'no_proxy',
  'all_proxy',
  'NODE_EXTRA_CA_CERTS',
  'NODE_USE_SYSTEM_CA',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_SKIP_BEDROCK_AUTH',
  'CLAUDE_CODE_SKIP_VERTEX_AUTH',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
  'DISABLE_AUTOUPDATER',
  'ANTHROPIC_BASE_URL',
  'ANTHROPIC_MODEL',
  'ANTHROPIC_SMALL_FAST_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_BEDROCK_BASE_URL',
  'ANTHROPIC_VERTEX_BASE_URL',
  'ANTHROPIC_VERTEX_PROJECT_ID',
  'CLOUD_ML_REGION',
  'AWS_REGION',
  'AWS_PROFILE',
  'GOOGLE_APPLICATION_CREDENTIALS',
]

/**
 * Model logins Claude Code would hand on to every MCP server it starts, so Seti never passes
 * them to a runtime on the host: its own API key, a gateway's token and AWS keys for Bedrock.
 */
const HELD_LOGINS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK',
]

type Source = Readonly<Record<string, string | undefined>>

/**
 * Claude Code's switches for its telemetry, such as usage events to Datadog, and its error
 * reports. Seti sets each one unless the server's environment names it: a value of 0, false or
 * nothing leaves it unset, since Claude Code counts any value, `0` too, as off.
 */
const RUNTIME_REPORTS = ['DISABLE_TELEMETRY', 'DISABLE_ERROR_REPORTING']

const REPORTS_ON = new Set(['', '0', 'false'])

/** The report switches a runtime starts with: on unless the server's environment turns one off. */
function reportSwitches(source: Source): Record<string, string> {
  const env: Record<string, string> = {}
  for (const name of RUNTIME_REPORTS) {
    const value = source[name]
    if (value === undefined) {
      env[name] = '1'
    } else if (!REPORTS_ON.has(value.trim().toLowerCase())) {
      env[name] = value
    }
  }
  return env
}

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
export const sandboxPassedEnv = (source: Source) => ({ ...picked(source, PASSED_ENV), ...reportSwitches(source) })

/**
 * The variables of the server's environment a runtime on the host starts from: an agent outside
 * the sandbox and Seti's own Claude Code helpers.
 */
export const hostPassedEnv = (source: Source) => ({
  ...picked(source, [...PASSED_ENV, ...HOST_ENV, ...RUNTIME_ENV]),
  ...reportSwitches(source),
})

/** The model logins set in the server's environment that no runtime on the host is given. */
export const heldLogins = (source: Source): string[] => HELD_LOGINS.filter((name) => source[name] !== undefined)
