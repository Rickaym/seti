import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { McpConfigScope, McpOAuthClient, McpServerChange, McpServerRequest } from '@seti/shared'
import { probeEnv } from './capabilities.js'
import { CLAUDE_BIN } from './config.js'
import { HttpError } from './http.js'

const exec = promisify(execFile)

const CLI_TIMEOUT_MS = 60_000

export type RunCli = (args: string[], cwd: string, env?: Record<string, string>) => Promise<void>

const runClaudeCli: RunCli = async (args, cwd, env = {}) => {
  await exec(CLAUDE_BIN, args, { cwd, env: { ...probeEnv(), ...env }, timeout: CLI_TIMEOUT_MS })
}

/** The CLI reads a client secret from this variable, which keeps it out of the process list. */
const SECRET_ENV = 'MCP_CLIENT_SECRET'

function oauthArgs(oauth: McpOAuthClient | undefined): string[] {
  if (oauth === undefined) {
    return []
  }
  const port = oauth.callback_port === undefined ? [] : ['--callback-port', String(oauth.callback_port)]
  const secret = oauth.client_secret === undefined || oauth.client_secret === '' ? [] : ['--client-secret']
  return ['--client-id', oauth.client_id, ...port, ...secret]
}

const secretEnv = (input: McpServerRequest): Record<string, string> =>
  input.transport !== 'stdio' && (input.oauth?.client_secret ?? '') !== ''
    ? { [SECRET_ENV]: input.oauth?.client_secret ?? '' }
    : {}

/** `claude mcp add` arguments: options, then `--`, then positionals, so no value parses as a flag. */
export function addArgs(input: McpServerRequest): string[] {
  const head = ['mcp', 'add', '--scope', input.scope]
  if (input.transport === 'stdio') {
    const env = input.env.flatMap(({ key, value }) => ['-e', `${key}=${value}`])
    return [...head, ...env, '--', input.name, input.command, ...input.args]
  }
  const headers = input.headers.flatMap(({ key, value }) => ['-H', `${key}: ${value}`])
  const oauth = oauthArgs(input.oauth)
  return [...head, '--transport', input.transport, ...headers, ...oauth, '--', input.name, input.url]
}

export const removeArgs = (name: string, scope: McpConfigScope) => ['mcp', 'remove', '--scope', scope, '--', name]

/** A configured server and its config entry, as Claude Code stores it. */
export interface SecretTarget {
  name: string
  scope: McpConfigScope
  entry: Record<string, unknown>
}

/** `claude mcp add-json` arguments; with a secret, the CLI reads it from SECRET_ENV. */
export const addJsonArgs = (name: string, scope: McpConfigScope, entry: string, secret: boolean) => [
  ...['mcp', 'add-json', '--scope', scope, ...(secret ? ['--client-secret'] : [])],
  ...['--', name, entry],
]

const headerValues = (entry: Record<string, unknown>): string[] => {
  const headers = entry.headers
  return typeof headers === 'object' && headers !== null
    ? Object.values(headers).filter((value): value is string => typeof value === 'string')
    : []
}

const secretsOf = (input: McpServerRequest) =>
  (input.transport === 'stdio'
    ? [...input.env.map((p) => p.value), ...input.args]
    : [...input.headers.map((p) => p.value), input.oauth?.client_secret ?? '']
  )
    .map((value) => value.trim())
    .filter((value) => value.length >= 3)

function redact(text: string, secrets: string[]): string {
  return secrets.reduce((out, secret) => out.split(secret).join('[redacted]'), text)
}

function cliFailure(e: unknown, secrets: string[]): HttpError {
  const error = e as { code?: unknown; stderr?: unknown; message?: unknown }
  if (error.code === 'ENOENT') {
    return new HttpError(500, `Claude Code CLI not found (${CLAUDE_BIN}); set SETI_CLAUDE_BIN`)
  }
  const stderr = typeof error.stderr === 'string' ? error.stderr.trim() : ''
  const message = typeof error.message === 'string' ? error.message : 'claude mcp failed'
  return new HttpError(400, redact(stderr === '' ? message : stderr, secrets))
}

/** Wraps `claude mcp add|remove`; responses carry the name and scope only, never values. */
export function createMcpConfig(run: RunCli = runClaudeCli) {
  const add = async (input: McpServerRequest, cwd: string): Promise<McpServerChange> => {
    try {
      await run(addArgs(input), cwd, secretEnv(input))
    } catch (e) {
      throw cliFailure(e, secretsOf(input))
    }
    return { name: input.name, scope: input.scope }
  }

  const remove = async (name: string, scope: McpConfigScope, cwd: string): Promise<McpServerChange> => {
    try {
      await run(removeArgs(name, scope), cwd)
    } catch (e) {
      throw cliFailure(e, [])
    }
    return { name, scope }
  }

  /**
   * Gives a server's own OAuth client its secret as `claude mcp add --client-secret` does: the CLI
   * stores it with its credentials. The entry goes back unchanged if the add fails.
   */
  const setSecret = async (target: SecretTarget, secret: string, cwd: string): Promise<McpServerChange> => {
    const { name, scope, entry } = target
    const json = JSON.stringify(entry)
    const secrets = [secret, ...headerValues(entry)].filter((value) => value.length >= 3)
    try {
      await run(removeArgs(name, scope), cwd)
    } catch (e) {
      throw cliFailure(e, secrets)
    }
    try {
      await run(addJsonArgs(name, scope, json, true), cwd, { [SECRET_ENV]: secret })
    } catch (e) {
      await run(addJsonArgs(name, scope, json, false), cwd).catch((restore: unknown) => {
        process.stderr.write(`mcp: putting ${name} back failed: ${cliFailure(restore, secrets).message}\n`)
      })
      throw cliFailure(e, secrets)
    }
    return { name, scope }
  }

  return { add, remove, setSecret }
}

export const mcpConfig = createMcpConfig()
