import { UNRECOGNISED_NOTE } from '@seti/shared'
import { closeCardInfo, openCardInfo } from './support/card-info.js'
import { seedChangeRequest } from './support/change-requests.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { notice, showNotices } from './support/request-notices.js'
import { archiveSenders, askedFor } from './support/request-sends.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV, failureToasts: true })

test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank')
  await archiveSenders(request)
})

const ISSUE = {
  title: 'Fix login on Safari',
  team: 'ENG',
  priority: 2,
  description: 'Steps to reproduce:\n1. Open Safari',
}

test('on a phone an MCP call no entry knows reads as its action and server, and fits', async ({ page, request }) => {
  await page.goto('/#settings')
  const { task, card } = await askedFor(page, request, 'mcp__linear__save_issue', ISSUE)
  await expect(card).toContainText('Save issue in Linear')
  await expect(card).toContainText('title: "Fix login on Safari", team: "ENG", 1 more argument under Details')
  await expect(card.getByTestId('plain-message')).toContainText('Steps to reproduce:')
  await expect(card.getByTestId('plain-unrecognised')).toHaveCount(0)
  await expect(await openCardInfo(card)).toHaveText(UNRECOGNISED_NOTE)
  await closeCardInfo(card)
  await expect(card.getByRole('button', { name: `Open: ${task.title}` })).toBeVisible()
  await expect(card.getByRole('button', { name: /^(Yes|No|Allow|Deny):/ })).toHaveCount(0)
  await card.getByRole('button', { name: 'Details' }).click()
  await card.getByRole('button', { name: 'JSON' }).click()
  await expect(card.locator('code')).toContainText('"priority": 2')
  await expectFitsPhone(page, 'a generic request notification')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await card.screenshot({ path: test.info().outputPath(`generic-notice-phone-${scheme}.png`) })
  }
})

test('on a phone a host request says what it lets the agent do', async ({ page }) => {
  await page.goto('/#settings')
  const change = { kind: 'allow_host', host: 'api.fixtures.example.com', port: 443 }
  const { title } = await seedChangeRequest(change, 'Asks for access to api.fixtures.example.com:443')
  await showNotices(page)
  const card = notice(page, 'Proposed change', title)
  await expect(card).toContainText('Let this agent reach api.fixtures.example.com')
  await card.screenshot({ path: test.info().outputPath('change-notice-phone.png') })
})
