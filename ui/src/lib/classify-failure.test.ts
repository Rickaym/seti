import { classifyFailure, failureText, LAST_RESORT, type Failure } from '@seti/shared'
import { describe, expect, it } from 'vitest'

const IN = { sandboxed: true }
const OUT = { sandboxed: false }

/** Every word a failure shows, so a test can say what none of them may advise. */
const said = (failure: Failure) => failureText(failure)

describe('classifyFailure', () => {
  it('identifies a rejected Codex key without suggesting a Claude login', () => {
    const raw = 'unexpected status 401 Unauthorized: Incorrect API key provided: hidden'
    const failure = classifyFailure(raw, { runtime: 'codex', sandboxed: true })
    expect(failure.title).toBe('Codex API key rejected.')
    expect(said(failure)).not.toMatch(/Claude|hidden/)
    expect(classifyFailure(raw, { runtime: 'claude' }).title).toContain('Claude Code')
  })
  it.each([
    ['Claude Code process exited with code 1: rate limit reached for requests', 'rate_limit'],
    ['API Error: 429 {"type":"rate_limit_error"}', 'rate_limit'],
    ['Claude AI usage limit reached|1759420800', 'rate_limit'],
    ['Your credit balance is too low to access the Anthropic API', 'billing'],
    ['Invalid API key, please run /login', 'auth'],
    ['API Error: 401 {"type":"authentication_error","message":"OAuth token has expired"}', 'auth'],
    ['error_max_turns', 'step_limit'],
    ['error_max_budget_usd', 'cost_limit'],
  ])('reads %s as %s', (raw, kind) => {
    expect(classifyFailure(raw, IN).kind).toBe(kind)
  })

  it('reads a placeholder refusal as what it is', () => {
    const raw =
      'Seti sandbox proxy: refused a request to api.github.com carrying the placeholder of openai_key, and sent ' +
      'nothing. Seti sends a connection only to the hosts the user allowed for it.'
    expect(classifyFailure(raw, IN)).toEqual({
      kind: 'placeholder',
      title: 'Seti held back a connection placeholder.',
      hint: 'Seti sent nothing. Retry once the agent sends the connection only to its own hosts.',
      fix: null,
    })
  })

  it("names the model's window when a request is larger than it", () => {
    const vllm =
      '{"error":{"message":"This model\'s maximum context length is 65536 tokens. However, your prompt contains at least 65537 input tokens.","code":400}}'
    expect(classifyFailure(vllm).title).toBe("The request is larger than this model's window of 65,536 tokens.")
    expect(classifyFailure('{"error":{"code":"context_length_exceeded"}}').title).toBe(
      "The request is larger than the model's context window.",
    )
  })

  it('names the memory cap that stopped the agent, and offers the cap', () => {
    const note = 'The agent was stopped: its process tree hit its 6 GB memory cap; the turn ended'
    expect(classifyFailure(`${note}\nClaude Code process terminated by signal SIGKILL`, IN)).toEqual({
      kind: 'memory',
      title: "The agent's 6 GB memory cap stopped it.",
      hint: "Raise the agent's memory cap in its settings, Session, or have it run one build at a time.",
      fix: { kind: 'memory' },
    })
    const heap = 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory'
    expect(classifyFailure(heap, IN)).toMatchObject({ kind: 'memory', title: 'A Node process ran out of heap.' })
  })

  it('reads a kill with no named cause as the kill alone, not as a memory cap', () => {
    expect(classifyFailure('Claude Code process terminated by signal SIGKILL', IN)).toEqual({
      kind: 'crash',
      title: 'Claude Code was stopped by SIGKILL.',
      hint: 'Restart the session, then retry the turn.',
      fix: null,
    })
    expect(classifyFailure('Claude Code process exited with code 1', IN).title).toBe('Claude Code exited with code 1.')
  })

  it.each([
    [
      'MCP server "tracker": OAuth token expired; re-authorization needed',
      'The MCP server tracker needs you to sign in again.',
    ],
    [
      "Seti sandbox: the host's sign-in to the MCP server docs expired and could not be refreshed, so retrying " +
        'will not help. Tell the user to sign in to docs again on its card in Settings, MCP servers, and wait.',
      'The MCP server docs needs you to sign in again.',
    ],
  ])('reads an MCP sign-in failure as the server, never as the Claude login: %s', (raw, title) => {
    expect(classifyFailure(raw, IN)).toEqual({
      kind: 'mcp_sign_in',
      title,
      hint: 'Sign in on its card in Settings, MCP servers, then retry the turn.',
      fix: { kind: 'page', page: 'mcp' },
    })
  })

  it('names an MCP server that failed, its 5xx included, apart from the model provider', () => {
    const raw = 'MCP server "langfuse" connection failed: connect ECONNREFUSED 127.0.0.1:3000'
    expect(classifyFailure(raw, IN)).toMatchObject({ kind: 'mcp', title: 'The MCP server langfuse failed.' })
    expect(classifyFailure('MCP server "tracker": HTTP 502 Bad Gateway', IN).kind).toBe('mcp')
  })

  it('sends an SSH key error to SSH access, never to the sandbox', () => {
    const failure = classifyFailure('deploy@build.example.test: Permission denied (publickey).', IN)
    expect(failure).toEqual({
      kind: 'ssh',
      title: 'SSH could not log in to build.example.test.',
      hint: "Keys stay in Seti's ssh-agent: turn the host on under SSH in the agent's access, and add its key in Settings, SSH if it has none.",
      fix: { kind: 'access' },
    })
    const github = 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.'
    expect(classifyFailure(github, IN)).toMatchObject({
      kind: 'ssh',
      title: 'GitHub refused the SSH login.',
      fix: null,
    })
    expect(classifyFailure('Host key verification failed.', IN).kind).toBe('ssh')
  })

  it('names a host the sandbox refused and offers to allow it', () => {
    const raw =
      'Seti sandbox: registry.example.test is not on the allowed hosts list, so retrying will not help. Ask for ' +
      'it with the request_change tool ({kind: "allow_host", host: "registry.example.test"}), or tell the user, and wait.'
    expect(classifyFailure(raw, IN)).toEqual({
      kind: 'host',
      title: 'The sandbox refused registry.example.test: it is not an allowed host.',
      hint: 'Allow it if the agent needs it, or answer the request the agent raised for it.',
      fix: { kind: 'host', host: 'registry.example.test' },
    })
    const connect = 'CONNECT failed: 403 Forbidden: Seti sandbox does not allow api.vendor.test for this agent'
    expect(classifyFailure(connect, IN).fix).toEqual({ kind: 'host', host: 'api.vendor.test' })
    const port = 'Seti sandbox: db.vendor.test:8443 is not on the allowed hosts list, so retrying will not help.'
    expect(classifyFailure(port, IN).fix).toEqual({ kind: 'host', host: 'db.vendor.test' })
  })

  it("reads Seti's own proxy apart from the provider", () => {
    const raw = 'Seti sandbox proxy: the user denied "Merge PR #12", so nothing was sent.'
    expect(classifyFailure(raw, IN)).toMatchObject({ kind: 'proxy', title: "Seti's proxy stopped a request." })
  })

  it('offers the folder for a path the sandbox kept out, read only or hidden', () => {
    const denied = "Error: EACCES: permission denied, open '/srv/team/reports/q3.csv'"
    expect(classifyFailure(denied, IN)).toEqual({
      kind: 'folder',
      title: 'The sandbox kept /srv/team/reports/q3.csv from the agent.',
      hint: "If the agent needs it, add its folder to the agent. Your home, keys and Seti's data stay out.",
      fix: { kind: 'folder', path: '/srv/team/reports' },
    })
    const readOnly = "touch: cannot touch '/srv/shared/notes': Read-only file system"
    expect(classifyFailure(readOnly, IN)).toMatchObject({
      kind: 'folder',
      title: '/srv/shared/notes is read only in the sandbox.',
      fix: { kind: 'folder', path: '/srv/shared/notes' },
    })
  })

  it('reads a bare permission denied as neutral, and a path outside the sandbox never as the sandbox', () => {
    expect(classifyFailure('permission denied', IN)).toMatchObject({ kind: 'unknown', fix: null })
    const outside = classifyFailure("Error: EACCES: permission denied, open '/srv/team/q3.csv'", OUT)
    expect(outside.kind).toBe('unknown')
    expect(said(outside)).not.toMatch(/sandbox/i)
  })

  it("says the sandbox's own localhost holds no service of the host, with Docker first", () => {
    const failure = classifyFailure('Error: connect ECONNREFUSED 127.0.0.1:5432', IN)
    expect(failure).toMatchObject({
      kind: 'local_service',
      title: 'Nothing answers on 127.0.0.1:5432 in the sandbox.',
      fix: { kind: 'access' },
    })
    expect(failure.hint?.indexOf('Docker')).toBeLessThan(failure.hint?.indexOf(LAST_RESORT) ?? 0)
    const socket =
      'psql: error: connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed: No such file or directory'
    expect(classifyFailure(socket, IN).title).toBe(
      'Nothing answers on /var/run/postgresql/.s.PGSQL.5432 in the sandbox.',
    )
  })

  it('says traffic that is not HTTP has no way out yet, and names the last resort last', () => {
    const failure = classifyFailure('sendto: Network is unreachable', IN)
    expect(failure.kind).toBe('no_network')
    expect(failure.hint?.endsWith(LAST_RESORT)).toBe(true)
    expect(classifyFailure('sendto: Network is unreachable', OUT).kind).toBe('unknown')
  })

  it("tells the model provider's 5xx from any other 5xx", () => {
    expect(classifyFailure('API Error: 529 {"type":"overloaded_error","message":"Overloaded"}', IN)).toMatchObject({
      kind: 'api',
      title: "The model provider's API failed with 529.",
    })
    expect(classifyFailure('curl: (22) The requested URL returned error: 502', IN).kind).toBe('unknown')
  })

  it('names the host a connection failed on', () => {
    const provider = 'request to https://api.anthropic.com/v1/messages failed: getaddrinfo ENOTFOUND api.anthropic.com'
    expect(classifyFailure(provider, IN)).toMatchObject({
      kind: 'network',
      title: 'Seti could not reach api.anthropic.com.',
    })
    expect(classifyFailure('getaddrinfo ENOTFOUND db.internal.test', OUT)).toMatchObject({
      kind: 'unreachable',
      title: 'Could not connect to db.internal.test.',
    })
  })

  it('reads a sandbox that cannot start as a host setup to fix', () => {
    expect(classifyFailure("Couldn't start: bwrap: Operation not permitted\nat spawn", IN)).toEqual({
      kind: 'sandbox',
      title: "Couldn't start: bwrap: Operation not permitted",
      hint: "Settings, Sandbox shows what this host lacks; on Ubuntu 23.10 and later it needs Seti's AppArmor profile.",
      fix: { kind: 'page', page: 'sandbox' },
    })
  })

  it('stays neutral about an error it does not know, with its first line', () => {
    expect(classifyFailure('Something odd happened\nat line 2', IN)).toEqual({
      kind: 'unknown',
      title: 'Stopped with an error: Something odd happened',
      hint: null,
      fix: null,
    })
    expect(classifyFailure('', IN).title).toBe('Stopped with an error.')
    const long = classifyFailure(`Couldn't start: ${'x'.repeat(300)}`)
    expect(long).toMatchObject({
      kind: 'unknown',
      hint: 'Retry the turn or restart the session once the cause is fixed.',
    })
    expect(long.title).toHaveLength(120)
  })

  it.each([
    'permission denied',
    "EACCES: permission denied, open '/home/user/.ssh/id_ed25519'",
    'git@github.com: Permission denied (publickey).',
    'MCP server "tracker": 401 Unauthorized',
    'Claude Code process terminated by signal SIGKILL',
    'bwrap: Operation not permitted',
    'Error: connect ECONNREFUSED 127.0.0.1:5432',
    'sendto: Network is unreachable',
  ])('never advises turning the sandbox off first: %s', (raw) => {
    const words = said(classifyFailure(raw, IN))
    expect(words).not.toMatch(/turn (?:it|the sandbox) off|without the sandbox/i)
    expect(words.replace(LAST_RESORT, '')).not.toMatch(/outside the sandbox/i)
  })
})
