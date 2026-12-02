import { createHash } from 'node:crypto'
import { isRecord, type McpHostState } from '@seti/shared'
import { audit } from './audit.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { readHostConfig } from './mcp-borrowed.js'
import { mcpHostServers } from './store/mcp-host.js'

/** A stdio server of the user scope of the user's Claude Code config, as Seti runs it on the host. */
export interface HostEntry {
  name: string
  command: string
  args: string[]
  env: Record<string, string>
  cwd: string | null
}

const strings = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((each) => typeof each === 'string') ? value : null

const stringMap = (value: unknown): Record<string, string> | null =>
  isRecord(value) && Object.values(value).every((each) => typeof each === 'string')
    ? (value as Record<string, string>)
    : null

/** The entry as Seti would run it, or null when it is not a stdio server Seti can read. */
function entryOf(name: string, server: unknown): HostEntry | null {
  if (!isRecord(server) || (server.type ?? 'stdio') !== 'stdio' || typeof server.command !== 'string') {
    return null
  }
  const args = server.args === undefined ? [] : strings(server.args)
  const env = server.env === undefined ? {} : stringMap(server.env)
  const cwd = server.cwd === undefined ? null : server.cwd
  if (args === null || env === null || (cwd !== null && typeof cwd !== 'string')) {
    return null
  }
  return { name, command: server.command, args, env, cwd }
}

/**
 * The stdio servers of the user scope of the user's own config, by name. Project files and
 * per-folder entries never count: an agent can write a folder's `.mcp.json`.
 */
export function userStdioServers(host: Record<string, unknown> = readHostConfig()): Map<string, HostEntry> {
  const servers = isRecord(host.mcpServers) ? host.mcpServers : {}
  const entries = Object.entries(servers).flatMap(([name, server]) => {
    const entry = entryOf(name, server)
    return entry === null ? [] : [entry]
  })
  return new Map(entries.map((entry) => [entry.name, entry]))
}

/** What the switch pins: the program, its arguments, the names of its variables and its folder. */
export function fingerprint(entry: HostEntry): string {
  const pinned = [
    entry.command,
    entry.args,
    Object.keys(entry.env).toSorted((a, b) => a.localeCompare(b, 'en')),
    entry.cwd,
  ]
  return createHash('sha256').update(JSON.stringify(pinned)).digest('hex')
}

/** Each server's switch: off, on, or turned on for a config entry that has changed since. */
export async function hostStates(entries = userStdioServers()): Promise<Map<string, McpHostState>> {
  const rows = new Map((await mcpHostServers.all()).map((row) => [row.name, row.fingerprint]))
  return new Map(
    [...entries.values()].map((entry): [string, McpHostState] => {
      const pinned = rows.get(entry.name)
      if (pinned === undefined) {
        return [entry.name, 'off']
      }
      return [entry.name, pinned === fingerprint(entry) ? 'on' : 'changed']
    }),
  )
}

/** The servers that run on the host now: switched on, for the entry as it still reads. */
export async function hostedEntries(entries = userStdioServers()): Promise<HostEntry[]> {
  const states = await hostStates(entries)
  return [...entries.values()].filter((entry) => states.get(entry.name) === 'on')
}

/** The names of the servers that run on the host, which no sandbox starts itself. */
export const hostedNames = async (): Promise<string[]> => (await hostedEntries()).map((entry) => entry.name)

/**
 * Turns Runs on the host on or off for a stdio server of the user's own config. Only the user
 * does: it decides what runs outside every sandbox, so the EA, agents and mods are refused.
 */
export async function setHostServer(name: string, on: boolean): Promise<void> {
  refuseDelegates('choose whether an MCP server runs on the host')
  const entry = userStdioServers().get(name)
  if (on && entry === undefined) {
    throw new HttpError(400, `${name} is not a stdio server of your user config, so it cannot run on the host`)
  }
  if (on && entry !== undefined) {
    await mcpHostServers.set(name, fingerprint(entry))
  } else if (!(await mcpHostServers.remove(name))) {
    return
  }
  await audit.record({
    actor: 'user',
    kind: 'mcp.host_changed',
    subject_type: 'mcp_server',
    subject_id: name,
    summary: `${on ? 'Turned on' : 'Turned off'} Runs on the host for MCP server ${name}`,
    detail: { server: name, on },
  })
}
