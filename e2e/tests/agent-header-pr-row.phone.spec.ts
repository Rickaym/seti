import { randomUUID } from 'node:crypto'
import { openSeedDb } from './support/db.js'
import { paths } from './support/env.js'
import { expect, test } from './support/fixtures.js'
import { openAgentPrs } from './support/phone-agent.js'
import { expectTouchTarget } from './support/phone-layout.js'

const PR = 'https://github.com/e2e/dashboard/pull/432'
/** The terminal bar's 44px row and its rule, which the phone agent header shares. */
const HEADER_PX = 45

async function seedAgent(title: string, prs: readonly string[]): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, title, paths.checkout, at)
  for (const url of prs) {
    await db.run(`INSERT INTO task_pr (task_id, pr_url, linked_at, source) VALUES (?, ?, ?, 'user')`, id, url, at)
  }
  await db.close()
  return id
}

for (const prs of [[], [PR]] as const) {
  test(`with ${String(prs.length)} PRs the phone header is one row and Link PR opens the picker`, async ({ page }) => {
    const id = await seedAgent(`E2E phone header ${String(prs.length)} PRs`, prs)
    await page.goto(`/#agents/${id}`)
    const header = page.getByTestId('agent-header')
    await expect(header).toBeVisible()
    await expect(header.getByRole('group', { name: /^Pull request / })).toHaveCount(0)
    expect(Math.round((await header.boundingBox())?.height ?? 0)).toBe(HEADER_PX)
    const sheet = await openAgentPrs(page)
    const link = sheet.getByRole('button', { name: 'Link PR' })
    await expectTouchTarget(link)
    await link.tap()
    await expect(sheet.getByRole('textbox', { name: 'Pull request URL' })).toBeVisible()
  })
}
