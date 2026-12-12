import type { Page } from '@playwright/test'
import { agentHeader } from './support/calm-header.js'
import { agentWithTwoFailing, BOTH, mockFailing, promptsOf } from './support/fix-ci.js'
import { expect, test } from './support/fixtures.js'
import { startAgent } from './support/many-prs.js'
import { agentCount, expectNoFixCiToast, linkPrs, ownMessages, prUrl, QUIET, watchStarts } from './support/pr-ci.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

/** Opens the list of linked PRs from the header's PR chip. */
async function openLinkedPrs(page: Page) {
  await agentHeader(page).locator('[data-pr-chip]').click()
  const list = page.getByRole('dialog', { name: /^Linked PRs/ })
  await expect(list).toBeVisible()
  return list
}

test('Fix CI in the agent header sends one short message naming both failing PRs', async ({ page, request }) => {
  await mockFailing(page)
  const agent = await agentWithTwoFailing(request, 'E2E fix CI all')
  const starts = watchStarts(page)
  await page.goto(`/#agents/${agent.id}`)
  const list = await openLinkedPrs(page)
  await expect(list.getByRole('listitem', { name: /red#5/ })).toContainText('CI fail')
  const before = await agentCount(request)

  const fix = list.getByTestId('fix-ci-all')
  await expect(fix).toHaveText('Fix CI')
  await fix.hover()
  await expect(page.getByRole('tooltip')).toContainText('Ask the agent to fix failing CI on all 2 PRs')
  await fix.click()
  await expect(ownMessages(page, BOTH)).toHaveCount(1)
  await expectNoFixCiToast(page)
  await expect.poll(async () => promptsOf(request, agent.id)).toEqual([BOTH])
  expect(await agentCount(request)).toBe(before)
  expect(starts).toEqual([])
})

test('the header has no Fix CI while no linked PR fails', async ({ page, request }) => {
  await mockFailing(page)
  const agent = await startAgent(request, 'E2E fix CI none')
  await linkPrs(agent.id, [prUrl(QUIET, 1)])
  await page.goto(`/#agents/${agent.id}`)
  await expect(agentHeader(page).getByRole('button', { name: 'Fix CI', exact: true })).toHaveCount(0)
  const list = await openLinkedPrs(page)
  await expect(list.getByRole('listitem', { name: /quiet#1/ })).toContainText('CI pass')
  await expect(list.getByRole('button', { name: 'Fix CI', exact: true })).toHaveCount(0)
})
