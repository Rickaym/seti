import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import os from 'node:os'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { CallToolResult, ListToolsResult } from '@modelcontextprotocol/sdk/types.js'
import { audit } from './audit.js'
import { errorText } from './error-text.js'
import type { HostEntry } from './mcp-host.js'
import { SCOPE_INSTANCE, scopeArgs, scopeHost, userBus, type ScopeHost } from './memory-scope.js'
import { answerServerQuestions, type RelayNotes } from './relay-elicit.js'
import { redactSecrets } from './scrub.js'

/** The variables of Seti's own environment a host server gets; nothing else of Seti's reaches it. */
const PASSED = ['HOME', 'LOGNAME', 'PATH', 'SHELL', 'TERM', 'USER', 'LANG', 'XDG_RUNTIME_DIR'] as const

/** The environment a host server starts with: the user's basics, then what its config entry sets. */
export function hostEnv(entry: HostEntry, from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const basics = PASSED.flatMap((key) => {
    const value = from[key]
    return value === undefined ? [] : [[key, value] as const]
  })
  return { ...Object.fromEntries(basics), ...entry.env }
}

/** Each host server's scope: memory, a CPU ceiling and a process count, apart from any agent's. */
const CAP = { high_mb: 768, max_mb: 1024, swap_max_mb: 0 }
const CPU = { quota_percent: 100 }
const TASKS_MAX = 64

const START_TIMEOUT_MS = 30_000
const CALL_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000
/** How often one session starts a server, the first time included, before it gives up. */
const MAX_STARTS = 3

/** The program and arguments that start the entry, in a capped scope of its own when the host can. */
export function launchOf(
  entry: HostEntry,
  host: ScopeHost | null,
): { command: string; args: string[]; unit: string | null } {
  if (host === null) {
    return { command: entry.command, args: entry.args, unit: null }
  }
  const unit = `seti-${SCOPE_INSTANCE}-mcp-${randomBytes(6).toString('hex')}.scope`
  const extra = [`TasksMax=${String(TASKS_MAX)}`]
  const scope = { unit, cap: CAP, cpu: host.cpu ? CPU : null, bindTo: host.bindTo, extra }
  return { command: host.systemdRun, args: scopeArgs(scope, entry.command, entry.args), unit }
}

/** Starts the entry's program and connects to it; it is the user's program from the user's config. */
async function connect(
  entry: HostEntry,
  onClose: () => void,
  prepare: (client: Client) => void,
): Promise<{ client: Client; stop: () => void }> {
  const host = await scopeHost()
  const { command, args, unit } = launchOf(entry, host)
  const transport = new StdioClientTransport({
    command,
    args,
    env: hostEnv(entry),
    cwd: entry.cwd ?? os.homedir(),
    stderr: 'ignore',
  })
  const client = new Client({ name: 'seti-host-relay', version: '1.0.0' })
  client.onclose = onClose
  prepare(client)
  const stop = () => {
    void client.close()
    if (host !== null && unit !== null) {
      // Whatever the server started stops with its scope.
      execFile(host.systemctl, ['--user', 'stop', '--', unit], userBus(host), () => undefined)
    }
  }
  try {
    await client.connect(transport, { timeout: START_TIMEOUT_MS })
  } catch (e) {
    stop()
    throw e
  }
  return { client, stop }
}

type HostCall = (tool: string, args: Record<string, unknown>, signal: AbortSignal) => Promise<CallToolResult>

/** One session's copy of a host server: its tools, and a call that starts it again after a crash. */
export interface HostProcess {
  tools: ListToolsResult['tools']
  call: HostCall
  /** A call Seti makes for itself: the server's questions meanwhile are declined, and no notes go. */
  read: HostCall
  close: () => void
}

const failed = (text: string): CallToolResult => ({ content: [{ type: 'text', text }], isError: true })

const reasonOf = (e: unknown) => redactSecrets(errorText(e)).slice(0, 300)

async function recordStop(taskId: string, name: string, reason: string): Promise<void> {
  await audit.record({
    actor: 'system',
    kind: 'mcp.host_stopped',
    subject_type: 'mcp_server',
    subject_id: name,
    summary: `The ${name} MCP server on the host stopped for an agent: ${reason}`,
    detail: { server: name, task_id: taskId, reason },
  })
}

/** Starts a host server for one agent session and lists its tools; throws when it cannot start. */
export async function startHostProcess(taskId: string, entry: HostEntry): Promise<HostProcess> {
  let client: Client | null = null
  const stops: (() => void)[] = []
  let starts = 0
  let closing = false
  let notes: RelayNotes | null = null
  let reading = 0
  const prepare = (fresh: Client) => {
    notes = answerServerQuestions(fresh, taskId, entry.name, () => reading > 0)
  }
  const open = async (): Promise<Client> => {
    starts += 1
    const ended = () => {
      client = null
      if (!closing) {
        void recordStop(taskId, entry.name, 'its process ended')
      }
    }
    const opened = await connect(entry, ended, prepare)
    stops.push(opened.stop)
    client = opened.client
    return opened.client
  }
  const first = await open().catch(async (e: unknown) => {
    await recordStop(taskId, entry.name, `it did not start: ${reasonOf(e)}`)
    throw e
  })
  const listed = await first.listTools(undefined, { timeout: START_TIMEOUT_MS }).catch(async (e: unknown) => {
    closing = true
    stops.forEach((stop) => {
      stop()
    })
    await recordStop(taskId, entry.name, `it did not list its tools: ${reasonOf(e)}`)
    throw e
  })
  const { tools } = listed
  const running = async (): Promise<Client | string> => {
    if (client !== null) {
      return client
    }
    if (starts >= MAX_STARTS) {
      return `The ${entry.name} MCP server on the host stopped ${String(MAX_STARTS)} times; it starts again with the agent's next session.`
    }
    return open().catch((e: unknown) => `The ${entry.name} MCP server on the host did not start again: ${reasonOf(e)}`)
  }
  const run = async (tool: string, args: Record<string, unknown>, signal: AbortSignal) => {
    const live = await running()
    if (typeof live === 'string') {
      return { result: failed(live), ran: false }
    }
    const options = { signal, timeout: CALL_TIMEOUT_MS }
    try {
      // The server answered with its own MCP result.
      const result = (await live.callTool({ name: tool, arguments: args }, undefined, options)) as CallToolResult
      return { result, ran: true }
    } catch (e) {
      return { result: failed(`The ${entry.name} MCP server on the host failed this call: ${reasonOf(e)}`), ran: false }
    }
  }
  return {
    tools,
    call: async (tool, args, signal) => {
      const from = notes?.since() ?? 0
      const { result, ran } = await run(tool, args, signal)
      return ran && notes !== null ? notes.beside(result, from) : result
    },
    read: async (tool, args, signal) => {
      reading += 1
      try {
        return (await run(tool, args, signal)).result
      } finally {
        reading -= 1
      }
    },
    close: () => {
      closing = true
      client = null
      stops.forEach((stop) => {
        stop()
      })
    },
  }
}
