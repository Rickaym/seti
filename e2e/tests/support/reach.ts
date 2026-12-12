import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import type { AgentReach, ReachItem } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { unique } from './fixtures.js'

/** An idle agent with the default access: Seti control Self and Workers off. */
export async function idleAgent(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, unique(title), paths.checkout, new Date().toISOString())
  await db.close()
  return id
}

const off = (fields: Pick<ReachItem, 'key' | 'group' | 'name' | 'why' | 'lever'>): ReachItem => ({
  detail: null,
  state: 'off',
  source: 'default',
  agent_ask: null,
  ea_may: false,
  used: null,
  ...fields,
})

/** A refused host, a credential without a GitHub token, and what the sandbox keeps out. */
const PLANTED: readonly ReachItem[] = [
  off({
    key: 'host:api.vendor.test:443',
    group: 'network',
    name: 'api.vendor.test',
    why: { code: 'not_allowed', text: 'Refused 3 times: not on its allowlist' },
    lever: { kind: 'allow_host', host: 'api.vendor.test', port: 443 },
  }),
  off({
    key: 'net:other',
    group: 'network',
    name: 'Other protocols',
    why: { code: 'not_http', text: 'Only HTTP and HTTPS leave the sandbox' },
    lever: { kind: 'switch', key: 'sandbox' },
  }),
  off({
    key: 'github',
    group: 'keys',
    name: 'GitHub',
    why: { code: 'no_token', text: 'Its credential has no GitHub token' },
    lever: { kind: 'page', page: 'credentials' },
  }),
]

/** Serves the agent's reach as a sandboxed agent's, the planted items in place of its own. */
export async function plantReach(page: Page, id: string): Promise<void> {
  await page.route(`**/api/tasks/${id}/reach**`, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { data: AgentReach }
    const keys = new Set(PLANTED.map((item) => item.key))
    const items = [...PLANTED, ...body.data.items.filter((item) => !keys.has(item.key))]
    await route.fulfill({ response: answer, json: { ...body, data: { ...body.data, isolation: 'closed', items } } })
  })
}
