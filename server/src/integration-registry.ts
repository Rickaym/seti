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
import { GMAIL_HOST, GMAIL_PROFILE, SLACK_PROFILE, WHATSAPP_PROFILE } from './messaging/profiles.js'
import { supportsNativeWhatsApp } from './whatsapp/local-install.js'

type Provider = IntegrationStatus['provider']
type Driver = IntegrationDriver & { provider: Provider }

function runtimeState(
  eligible: boolean,
  selected: { revision: string; provider: string } | undefined,
  revision: string,
  provider: Provider,
) {
  if (selected && (!eligible || selected.revision !== revision || selected.provider !== provider)) {
    return { native_stale: true }
  }
  return eligible ? { native: selected !== undefined } : {}
}

/** Keep one runtime definition and login. Manual management applies only to the exact
 * program or endpoint released by the user. Local and project configs never qualify. */
export async function integrationRegistry() {
  const host = readHostConfig()
  const entries = userStdioServers(host)
  const [states, clients, rows, native] = await Promise.all([
    hostStates(entries),
    markedSlackClients(markEntries(host)),
    sql<{ name: string; revision: string }[]>`SELECT name,revision FROM integration_manual`,
    runtimePins(),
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
    const managed = manual.get(name) !== revision
    const config = remotes.get(name)
    const entry = entries.get(name)
    const eligible =
      source === 'user' &&
      managed &&
      /^[a-zA-Z0-9_-]+$/u.test(name) &&
      !name.includes('__') &&
      ((provider === 'gmail' && nativeMailConfig(config)) ||
        (provider === 'whatsapp' && entry !== undefined && supportsNativeWhatsApp(entry)))
    const selected = native.find((row) => row.name === name)
    drivers.push({
      name,
      provider,
      source,
      revision,
      managed,
      ...runtimeState(eligible, selected, revision, provider),
    })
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
    if (driver.native === true || driver.native_stale === true) {
      throw new HttpError(409, 'Switch back to connector tools before changing management.')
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
  await sql`DELETE FROM integration_runtime WHERE name=${name}`
  await sql`DELETE FROM integration_manual WHERE name=${name}`
}

export const runtimePins = async () =>
  sql<
    { name: string; revision: string; provider: 'gmail' | 'whatsapp' }[]
  >`SELECT name,revision,provider FROM integration_runtime ORDER BY name`

/** Preserve the account name, grants, approval rules and follows across a switch. */
export async function setIntegrationRuntime(name: string, input: { revision: string; native: boolean }) {
  refuseDelegates('switch integration tools')
  return withConfigWrite(async () => {
    const { drivers } = await integrationRegistry()
    const driver = drivers.find((d) => d.name === name && d.revision === input.revision)
    if (!driver || (driver.native === undefined && (input.native || driver.native_stale !== true))) {
      throw new HttpError(409, 'Check this account and refresh Integrations before switching tools.')
    }
    if (input.native) {
      await validateAccount(driver)
      await sql`INSERT INTO integration_runtime(name,revision,provider) VALUES (${name},${driver.revision},${driver.provider}) ON CONFLICT(name) DO UPDATE SET revision=excluded.revision,provider=excluded.provider`
    } else {
      await sql`DELETE FROM integration_runtime WHERE name=${name}`
    }
    await audit.record({
      actor: 'user',
      kind: 'mcp.management_changed',
      subject_type: 'mcp_server',
      subject_id: name,
      summary: `Use ${input.native ? 'native' : 'connector'} tools for ${name}`,
      detail: { provider: driver.provider, native: input.native },
    })
    return { ...driver, native_stale: undefined, native: input.native }
  })
}

async function validateAccount(driver: Driver) {
  const { name } = driver
  if (driver.provider === 'gmail') {
    if ((await runtimePins()).some((p) => p.provider === 'gmail' && p.name !== name)) {
      throw new HttpError(409, 'Restore the previous Gmail account first. Follows use a single mailbox.')
    }
    const { gmailLogin } = await import('./gmail/grant.js')
    const { checkMailThreading } = await import('./gmail/readiness.js')
    if (gmailLogin()?.name !== name || (await checkMailThreading()).state !== 'ready') {
      throw new HttpError(409, 'Check Gmail API access and the signed-in mailbox before switching tools.')
    }
  } else {
    const { bridgeConnection } = await import('./whatsapp/bridge.js')
    const state = await bridgeConnection(name, false)
    if (!state.paired || !state.connected || state.outdated) {
      throw new HttpError(409, 'Check the local WhatsApp bridge and phone link first.')
    }
  }
}

function nativeMailConfig(config: unknown) {
  return (
    isRecord(config) &&
    config.type === 'http' &&
    config.url === `https://${GMAIL_HOST}/mcp/v1` &&
    config.headers === undefined
  )
}
