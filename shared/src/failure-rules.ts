import type { StoredRuntime } from './runtimes/stored.js'

/** What a failed turn was, as far as its error text says; `unknown` guesses nothing. */
export type FailureKind =
  | 'placeholder'
  | 'context'
  | 'memory'
  | 'mcp_sign_in'
  | 'rate_limit'
  | 'billing'
  | 'auth'
  | 'ssh'
  | 'host'
  | 'proxy'
  | 'mcp'
  | 'sandbox'
  | 'folder'
  | 'local_service'
  | 'no_network'
  | 'api'
  | 'network'
  | 'unreachable'
  | 'crash'
  | 'step_limit'
  | 'cost_limit'
  | 'interrupted'
  | 'unknown'

/** Settings pages a failure's fix opens. */
export type FailurePage = 'runtimes' | 'mcp' | 'sandbox'

/** The narrowest fix Seti offers for a failure: a folder, a host, a switch or a settings page. */
export type FailureFix =
  | { kind: 'folder'; path: string }
  | { kind: 'host'; host: string }
  | { kind: 'access' }
  | { kind: 'memory' }
  | { kind: 'page'; page: FailurePage }

/** What a failure reads as: the cause on one line, what to do, and the fix to offer. */
interface FailureReading {
  title: string
  hint: string | null
  fix: FailureFix | null
}

interface FailureRule {
  kind: FailureKind
  test: RegExp
  /** The cause exists only inside the sandbox, so an agent outside it never reads as it. */
  sandboxOnly?: true
  /** The reading, or null when the match turns out not to be this cause. */
  read: (match: RegExpExecArray, runtime?: StoredRuntime) => FailureReading | null
}

const CONSEQUENCE = "can read your home and Seti's own data"

/** What an agent outside the sandbox holds, said the same way wherever Seti says it. */
export const OUTSIDE_SANDBOX = `Outside the sandbox the agent ${CONSEQUENCE}.`

/** The one sentence that names leaving the sandbox, only where nothing narrower exists yet. */
export const LAST_RESORT = `The last resort is running the agent outside the sandbox, where it ${CONSEQUENCE}.`

const UNREACHABLE_CODES = 'ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ECONNRESET|EAI_AGAIN'

/** A connection error code, or Node's words for one. */
export const UNREACHABLE = new RegExp(`${UNREACHABLE_CODES}|fetch failed|socket hang up`, 'i')

/** What a provider or server says when a request is longer than the model's window. */
const CONTEXT_LENGTH =
  /maximum context length|context[_ ]length[_ ]exceeded|context window|prompt is too long|input is too long|too many (input )?tokens/i

const WINDOW = /(?:maximum context length is|context window of|limit of) (\d[\d,]*) tokens/i

const RETRY = 'Restart the session, then retry the turn.'
const MEMORY_HINT = "Raise the agent's memory cap in its settings, Session, or have it run one build at a time."
const MCP_PAGE = { kind: 'page', page: 'mcp' } as const

/** The window the error names, as people read it: "This model takes 65,536 tokens at most." */
function contextTitle(raw: string): string {
  const limit = WINDOW.exec(raw)?.[1]
  return limit === undefined
    ? "The request is larger than the model's context window."
    : `The request is larger than this model's window of ${Number(limit.replaceAll(',', '')).toLocaleString('en')} tokens.`
}

/** The host an SSH error names, from OpenSSH's own words. */
function sshHost(raw: string): string | null {
  const denied = raw.indexOf(': Permission denied (publickey')
  if (denied >= 0) {
    return raw.slice(0, denied).split(/[\s@]/).at(-1) ?? null
  }
  return /(?:connect to host|resolve hostname) (\S+)/.exec(raw)?.[1] ?? null
}

function sshReading(match: RegExpExecArray): FailureReading {
  const host = sshHost(match.input)
  if (host === 'github.com') {
    return {
      title: 'GitHub refused the SSH login.',
      hint: "Use an https remote: Seti's proxy adds the GitHub credentials, and SSH keys stay out of agents.",
      fix: null,
    }
  }
  return {
    title: host === null ? 'SSH could not log in.' : `SSH could not log in to ${host}.`,
    hint: "Keys stay in Seti's ssh-agent: turn the host on under SSH in the agent's access, and add its key in Settings, SSH if it has none.",
    fix: { kind: 'access' },
  }
}

/** The folder to offer for a refused path: its own folder when the path names a file. */
function folderOf(path: string): string {
  const parts = path.split('/').filter((part) => part !== '')
  const last = parts.at(-1) ?? ''
  const dot = last.lastIndexOf('.')
  const file = dot > 0 && dot < last.length - 1 && parts.length > 1
  return `/${(file ? parts.slice(0, -1) : parts).join('/')}`
}

/** A path the sandbox kept from the agent, or holds read only, and its folder to add. */
function folderReading(path: string, reason: string): FailureReading {
  const fix = { kind: 'folder', path: folderOf(path) } as const
  return /EROFS|Read-only/i.test(reason)
    ? {
        title: `${path} is read only in the sandbox.`,
        hint: 'If the agent must change it, add its folder to the agent with Read only off.',
        fix,
      }
    : {
        title: `The sandbox kept ${path} from the agent.`,
        hint: "If the agent needs it, add its folder to the agent. Your home, keys and Seti's data stay out.",
        fix,
      }
}

const mcpSignIn = (server: string): FailureReading => ({
  title: `The MCP server ${server} needs you to sign in again.`,
  hint: 'Sign in on its card in Settings, MCP servers, then retry the turn.',
  fix: MCP_PAGE,
})

/** Where the sandbox found nothing listening: a socket, or a host and port. */
const localTarget = ([, refused, server, port, socket]: RegExpExecArray) =>
  refused ?? socket ?? [server ?? 'localhost', port ?? ''].join(':')

function crashReading(match: RegExpExecArray): FailureReading {
  const [, who = 'The runtime', code, signal] = match
  if (code !== undefined) {
    return { title: `${who} exited with code ${code}.`, hint: RETRY, fix: null }
  }
  return { title: signal === undefined ? `${who} exited.` : `${who} was stopped by ${signal}.`, hint: RETRY, fix: null }
}

/** First match wins, so a rate limit that ended the process reads as a rate limit. */
export const FAILURE_RULES: readonly FailureRule[] = [
  {
    kind: 'placeholder',
    test: /Seti sandbox proxy: (refused a (request|body)|.* takes connection values in request bodies)/i,
    read: () => ({
      title: 'Seti held back a connection placeholder.',
      hint: 'Seti sent nothing. Retry once the agent sends the connection only to its own hosts.',
      fix: null,
    }),
  },
  {
    kind: 'context',
    test: CONTEXT_LENGTH,
    read: (match) => ({
      title: contextTitle(match.input),
      hint: 'Turn off MCP servers this agent does not need, shorten your instructions, or use a larger model.',
      fix: null,
    }),
  },
  {
    kind: 'memory',
    test: /hit its ([\d.]+ [KMG]?B) memory cap|(JavaScript heap) out of memory|\bout of memory\b|\bENOMEM\b/i,
    read: ([, cap, heap]) => {
      if (cap !== undefined) {
        return { title: `The agent's ${cap} memory cap stopped it.`, hint: MEMORY_HINT, fix: { kind: 'memory' } }
      }
      return heap === undefined
        ? { title: 'The agent ran out of memory.', hint: MEMORY_HINT, fix: { kind: 'memory' } }
        : {
            title: 'A Node process ran out of heap.',
            hint: "Give it a smaller build or a larger --max-old-space-size within the agent's memory cap.",
            fix: { kind: 'memory' },
          }
    },
  },
  {
    kind: 'mcp_sign_in',
    test: /sign-in to the MCP server (\S+) expired/,
    read: ([, server = '']) => mcpSignIn(server),
  },
  {
    kind: 'mcp_sign_in',
    test: /MCP server "([^"]+)"[^\n]*(?:auth|sign.?in|\b401\b|expired)/i,
    read: ([, server = '']) => mcpSignIn(server),
  },
  {
    kind: 'rate_limit',
    test: /rate[ _-]?limit|usage limit|too many requests|\b429\b|limit reached|quota/i,
    read: () => ({ title: 'Rate limit reached.', hint: 'Retry the turn once the limit resets.', fix: null }),
  },
  {
    kind: 'billing',
    test: /billing|credit balance|out of credits|account[ _]on[ _]hold|payment/i,
    read: () => ({
      title: 'The Claude account cannot pay for this turn.',
      hint: 'Check the plan in Settings, Account.',
      fix: { kind: 'page', page: 'runtimes' },
    }),
  },
  {
    kind: 'ssh',
    test: /Permission denied \(publickey|Host key verification failed|ssh: connect to host|ssh: Could not resolve hostname/i,
    read: sshReading,
  },
  {
    kind: 'auth',
    test: /authenticat|unauthori[sz]ed|\b401\b|invalid api key|\/login|not logged in|log ?in again|token (has )?expired/i,
    read: (match, runtime) => {
      if (runtime === 'codex') {
        return {
          title: /incorrect api key|invalid api key/i.test(match.input)
            ? 'Codex API key rejected.'
            : 'Codex authentication failed.',
          hint: 'Check the selected ChatGPT account or API key in Settings, Runtimes, Codex. Then retry.',
          fix: { kind: 'page', page: 'runtimes' },
        }
      }
      return {
        title: 'Claude Code is not logged in.',
        hint: 'Log in to Claude Code on the host, then retry. Settings, Account shows the login.',
        fix: { kind: 'page', page: 'runtimes' },
      }
    },
  },
  {
    kind: 'host',
    test: /Seti sandbox: (\S+?)(?::\d+)? is not on the allowed hosts list|Seti sandbox does not allow (\S+?)(?::\d+)? for this agent/,
    read: ([, listed, refused]) => {
      const host = listed ?? refused ?? ''
      return {
        title: `The sandbox refused ${host}: it is not an allowed host.`,
        hint: 'Allow it if the agent needs it, or answer the request the agent raised for it.',
        fix: { kind: 'host', host },
      }
    },
  },
  {
    kind: 'proxy',
    test: /Seti sandbox(?: proxy)?:/,
    read: () => ({
      title: "Seti's proxy stopped a request.",
      hint: 'Its own words, under Error details, say why and what to do.',
      fix: null,
    }),
  },
  {
    kind: 'mcp',
    test: /MCP server "([^"]+)"|\bmcp\b/i,
    read: ([, server]) => ({
      title: server === undefined ? 'An MCP server failed.' : `The MCP server ${server} failed.`,
      hint: 'Check it on its card in Settings, MCP servers, then retry the turn.',
      fix: MCP_PAGE,
    }),
  },
  {
    kind: 'sandbox',
    test: /\bbwrap\b|bubblewrap|\bseccomp\b|creating new namespace|setting up uid map/i,
    read: () => ({
      title: 'The sandbox could not start on this host.',
      hint: "Settings, Sandbox shows what this host lacks; on Ubuntu 23.10 and later it needs Seti's AppArmor profile.",
      fix: { kind: 'page', page: 'sandbox' },
    }),
  },
  {
    kind: 'folder',
    sandboxOnly: true,
    test: /\b(EACCES|EPERM|EROFS)\b[^'"\n]*['"](\/[^'"\n]*)['"]/,
    read: ([, code = '', path = '/']) => folderReading(path, code),
  },
  {
    kind: 'folder',
    sandboxOnly: true,
    test: /: (Permission denied|Read-only file system|Operation not permitted)/,
    read: (match) => {
      const path = match.input.slice(0, match.index).split(/\s/).at(-1)?.replaceAll(/['"]/g, '') ?? ''
      return path.startsWith('/') ? folderReading(path, match[1] ?? '') : null
    },
  },
  {
    kind: 'local_service',
    sandboxOnly: true,
    test: /ECONNREFUSED ((?:127\.0\.0\.1|localhost|::1):\d+)|server at "(localhost|127\.0\.0\.1)"[^\n]*?port (\d+)|on socket "([^"]+)"/,
    read: (match) => ({
      title: `Nothing answers on ${localTarget(match)} in the sandbox.`,
      hint:
        "The sandbox has its own localhost and none of this machine's sockets. Run the service in the agent's " +
        `own Docker, a switch in its access. A service on this machine has no way in yet. ${LAST_RESORT}`,
      fix: { kind: 'access' },
    }),
  },
  {
    kind: 'api',
    test: /API Error: (5\d\d)|overloaded|\bserver_error\b|"type":"api_error"/i,
    read: ([, status]) => ({
      title:
        status === undefined ? "The model provider's API failed." : `The model provider's API failed with ${status}.`,
      hint: 'This is usually brief. Retry in a minute.',
      fix: null,
    }),
  },
  {
    kind: 'network',
    test: /request to https?:\/\/([\w.-]+)(?:[/:]\S*)? failed|Unable to connect to API|API Error: Connection error/i,
    read: ([, host = "the model provider's API"]) => ({
      title: `Seti could not reach ${host}.`,
      hint: "Check the host's network, then retry.",
      fix: null,
    }),
  },
  {
    kind: 'no_network',
    sandboxOnly: true,
    test: /ENETUNREACH|Network is unreachable|EAI_AGAIN|Temporary failure in name resolution/i,
    read: () => ({
      title: 'The sandbox has no direct network.',
      hint:
        "Only HTTP and HTTPS leave it, through Seti's proxy: allow the host, or let the agent ask with " +
        `request_change. SIP, UDP and other traffic that is not HTTP have no way out yet. ${LAST_RESORT}`,
      fix: null,
    }),
  },
  {
    kind: 'unreachable',
    test: new RegExp(`(?:${UNREACHABLE_CODES}|ETIMEDOUT)(?: (\\S+))?|fetch failed|socket hang up`, 'i'),
    read: ([, target]) => ({
      title: target === undefined ? 'A connection failed.' : `Could not connect to ${target}.`,
      hint: 'Check that it runs and that its name is right, then retry.',
      fix: null,
    }),
  },
  {
    kind: 'crash',
    test: /\b(Claude Code|Codex|Gemini)? ?process (?:exited with code (\d+)|terminated by signal (SIG[A-Z]+)|exited)/,
    read: crashReading,
  },
]
