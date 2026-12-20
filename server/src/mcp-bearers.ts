import path from 'node:path'
import { isRecord } from '@seti/shared'
import { SETI_HOME } from './config.js'
import { readHostConfig } from './mcp-borrowed.js'
import { urlSecret } from './mcp-url-secret.js'
import { taskMcpChoices } from './store/mcp.js'

function pinnedUrl(endpoint: unknown) {
  if (typeof endpoint !== 'string' || !URL.canParse(endpoint) || urlSecret(endpoint) !== null) {
    return null
  }
  const url = new URL(endpoint)
  const extra = [url.username, url.password, url.search, url.hash, url.port]
  return url.protocol === 'https:' && extra.every((part) => part === '') ? url : null
}

/** Operator pins a user-scope server to its public endpoint. Defaults alone never grant a key. */
async function selected(taskId: string) {
  const pins = readHostConfig(path.join(SETI_HOME, 'mcp-bearers.json'))
  if (Object.keys(pins).length === 0) {
    return []
  }
  const choices = await taskMcpChoices.followed(taskId)
  const { mcpServers } = readHostConfig()
  if (!isRecord(mcpServers)) {
    return []
  }
  return Object.entries(pins).flatMap(([name, endpoint]) => {
    const server = mcpServers[name]
    if (choices[name] !== true || !isRecord(server) || server.type !== 'http' || server.url !== endpoint) {
      return []
    }
    const url = pinnedUrl(endpoint)
    if (url === null) {
      return []
    }
    if (!isRecord(server.headers) || server.env !== undefined || Object.keys(server.headers).length !== 1) {
      return []
    }
    const header = server.headers.Authorization ?? server.headers.authorization
    if (typeof header !== 'string' || !/^Bearer [a-z0-9._~+/-]+=*$/i.test(header)) {
      return []
    }
    return [{ name, url, token: header.slice(7) }]
  })
}

/** Only these non-secret fields may cross the node boundary. */
export async function bearerTargets(taskId: string) {
  return (await selected(taskId)).map(({ name, url }) => ({ name, host: url.hostname }))
}

/** Recheck the choice and host file per request so revocation takes effect immediately. */
export async function bearerFor(taskId: string, url: URL, denied: ReadonlySet<string>) {
  const matches = (await selected(taskId)).filter((entry) => entry.url.href === url.href && !denied.has(entry.name))
  return matches.length === 1 ? (matches[0]?.token ?? null) : null
}
