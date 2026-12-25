import type { IntegrationStatus } from '@seti/shared'
import { sql } from './db.js'
import { gmailLogin } from './gmail/grant.js'
import { integrationRegistry } from './integration-registry.js'
import { threadFollows } from './store/threads.js'

async function activeFollows() {
  const rows = await sql<{ service: string; following: number }[]>`SELECT f.service, count(*)::int AS following
    FROM thread_follow f JOIN task t ON t.id = f.task_id
    WHERE f.stopped_at IS NULL AND t.archived_at IS NULL GROUP BY f.service`
  return new Map(rows.map(({ service, following }) => [service, following]))
}

/** Check user config even before the first probe. Local project servers cannot grant host access. */
export async function integrationStatus(): Promise<IntegrationStatus[]> {
  const [ways, seen, { drivers, pending }, counts] = await Promise.all([
    threadFollows.ways(),
    threadFollows.lastInbound(),
    integrationRegistry(),
    activeFollows(),
  ])
  const catalog = await driverTools(drivers)
  const connections = (provider: IntegrationStatus['provider']) => {
    const accounts = drivers.filter((d) => d.provider === provider)
    return {
      provider,
      servers: accounts.map((d) => d.name),
      drivers: accounts.map(({ name, source, revision, managed, native, native_stale }) => ({
        name,
        source,
        revision,
        managed,
        ...(native === undefined ? {} : { native }),
        ...(native_stale === true ? { native_stale } : {}),
        ...catalog.get(name),
      })),
    }
  }
  return [
    {
      ...connections('gmail'),
      following: counts.get('gmail') ?? 0,
      host_required: [],
      replies: ways.mail,
      groups: false,
      dms: false,
      last_event_at: seen.gmail,
    },
    {
      ...connections('slack'),
      following: counts.get('slack') ?? 0,
      host_required: [],
      replies: ways.slack_replies || ways.slack_dms,
      groups: ways.slack_replies,
      dms: ways.slack_dms,
      last_event_at: seen.slack,
    },
    {
      ...connections('whatsapp'),
      following: counts.get('whatsapp') ?? 0,
      host_required: pending,
      replies: ways.whatsapp_groups || ways.whatsapp_chats,
      groups: ways.whatsapp_groups,
      dms: ways.whatsapp_chats,
      last_event_at: seen.whatsapp,
    },
  ]
}

/** Only return public tool names and a numeric project hint from the exact OAuth client. */
async function driverTools(drivers: Awaited<ReturnType<typeof integrationRegistry>>['drivers']) {
  const rows = new Map<string, { native_tools?: string[]; google_project?: string }>()
  for (const driver of drivers) {
    if (driver.native === undefined) {
      continue
    }
    if (driver.provider === 'gmail') {
      const login = gmailLogin()
      const project =
        login?.name === driver.name
          ? /^(\d{5,20})-[\w-]+\.apps\.googleusercontent\.com$/u.exec(login.clientId ?? '')?.[1]
          : undefined
      const { nativeGmailTools } = await import('./gmail/native.js')
      rows.set(driver.name, {
        native_tools: nativeGmailTools.map((tool) => tool.name),
        ...(project === undefined ? {} : { google_project: project }),
      })
    } else if (driver.provider === 'whatsapp') {
      const { whatsappTools } = await import('./whatsapp/native.js')
      rows.set(driver.name, { native_tools: whatsappTools.map((tool) => tool.name) })
    }
  }
  return rows
}
