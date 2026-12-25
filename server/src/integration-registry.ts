import { createHash } from 'node:crypto'
import { type IntegrationDriver, isRecord, provesHost, provesProgram, type IntegrationStatus } from '@seti/shared'
import { audit } from './audit.js'
import { sql, now } from './db.js'
import { refuseDelegates } from './ea-guard.js'
import { HttpError } from './http.js'
import { readHostConfig } from './mcp-borrowed.js'
import { hostStates, userStdioServers } from './mcp-host.js'
import { enabledPluginServers } from './mcp-identity.js'
import { markEntries, remoteHost } from './mcp-mark-entries.js'
import { markedSlackClients } from './mcp-marks.js'
import { withConfigWrite } from './mcp-write.js'
import { GMAIL_PROFILE, SLACK_PROFILE, WHATSAPP_PROFILE } from './messaging/profiles.js'

type Provider = IntegrationStatus['provider']
type Driver = IntegrationDriver & { provider: Provider }

/** Keep one runtime definition and login. Manual management applies only to the exact
 * program or endpoint released by the user. Local and project configs never qualify. */
export async function integrationRegistry() {
  const host = readHostConfig()
  const entries = userStdioServers(host)
  const [states, clients, rows] = await Promise.all([
    hostStates(entries),
    markedSlackClients(markEntries(host)),
    sql<{ name: string; revision: string }[]>`SELECT name,revision FROM integration_manual`,
  ])
  const remotes = new Map(enabledPluginServers())
  if (isRecord(host.mcpServers)) {
    for (const [name, entry] of Object.entries(host.mcpServers)) {
      remotes.set(name, entry)
    }
  }
  const servers = (service: 'gmail' | 'slack') => {
    const profile = service === 'gmail' ? GMAIL_PROFILE : SLACK_PROFILE
    return [...remotes].filter(([, entry]) => provesHost(profile.proof, remoteHost(entry))).map(([name]) => name)
  }
  const bridges = [...entries.values()]
    .filter((entry) => provesProgram(WHATSAPP_PROFILE.proof, [entry.command, ...entry.args].join(' ')))
    .map(({ name }) => name)

  const manual = new Map(rows.map((row) => [row.name, row.revision]))
  const pins = markEntries({ mcpServers: Object.fromEntries(remotes) })
  const drivers: Driver[] = []
  const add = (name: string, provider: Provider) => {
    const pin = pins.get(name)
    if (!pin) {
      return
    }
    const source = isRecord(host.mcpServers) && Object.hasOwn(host.mcpServers, name) ? 'user' : 'plugin'
    const revision = createHash('sha256')
      .update(JSON.stringify([name, provider, source, pin.fingerprint]))
      .digest('hex')
    drivers.push({ name, provider, source, revision, managed: manual.get(name) !== revision })
  }
  for (const name of servers('gmail')) {
    add(name, 'gmail')
  }
  for (const name of servers('slack')) {
    add(name, 'slack')
  }
  for (const name of clients) {
    if (pins.get(name)?.stdio === true) {
      add(name, 'slack')
    }
  }
  const pending: string[] = []
  for (const name of bridges) {
    if (clients.includes(name)) {
      continue
    }
    if (states.get(name) === 'on') {
      add(name, 'whatsapp')
    } else {
      pending.push(name)
    }
  }
  return { drivers, pending }
}

export async function setIntegrationOwner(name: string, input: Pick<Driver, 'provider' | 'revision' | 'managed'>) {
  refuseDelegates('change integration management')
  return withConfigWrite(async () => {
    const { drivers } = await integrationRegistry()
    const driver = drivers.find(
      (d) => d.name === name && d.provider === input.provider && d.revision === input.revision,
    )
    if (!driver) {
      throw new HttpError(409, 'This connection changed. Refresh Integrations and check the account.')
    }
    if (input.managed) {
      await sql`DELETE FROM integration_manual WHERE name=${name} AND revision=${driver.revision}`
    } else {
      await sql`INSERT INTO integration_manual (name,revision,changed_at) VALUES (${name},${driver.revision},${now()})
    ON CONFLICT(name) DO UPDATE SET revision=excluded.revision,changed_at=excluded.changed_at`
    }
    await audit.record({
      actor: 'user',
      kind: 'mcp.management_changed',
      subject_type: 'mcp_server',
      subject_id: name,
      summary: `Manage ${name} in ${input.managed ? 'Integrations' : 'MCP servers'}`,
      detail: { server: name, managed: input.managed },
    })
    return { ...driver, managed: input.managed }
  })
}

export async function assertManualConnection(match: (driver: Driver) => boolean) {
  const { drivers } = await integrationRegistry()
  if (drivers.some((d) => d.managed && match(d))) {
    throw new HttpError(
      409,
      'This account is managed in Integrations. Open Connection details and switch to manual management before removing it.',
    )
  }
}

export async function forgetManualConnection(name: string) {
  await sql`DELETE FROM integration_manual WHERE name=${name}`
}
