import type { Page } from '@playwright/test'
import { expectNoPrText, filterList, groupTitles, mockCalmPrs, rowOf, seedCalmAgents } from './support/calm-agents.js'
import { startCalm } from './support/calm-layout.js'
import { openSeedDb } from './support/db.js'
import { armed, expect, test } from './support/fixtures.js'
import { listMenuButton } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { deployingAgent } from './support/requests.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')
const tray = (page: Page) => main(page).getByRole('region', { name: 'Needs you' })
const group = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
const hashOf = (page: Page) => new URL(page.url()).hash

test('the phone Agents tab heads the list with the Needs you tray, then Running and Idle', async ({ page }) => {
  const seeded = await seedCalmAgents()
  const db = openSeedDb()
  await db.run('UPDATE task SET color = ? WHERE id = ?', '#4eb068', seeded.running)
  await db.close()
  await startCalm(page)
  await mockCalmPrs(page)
  await page.goto('/#agents')
  await filterList(main(page), seeded.prefix)

  await expect(tray(page).getByRole('button', { name: /^Needs you/ })).toHaveText(/Needs you\s*2/)
  expect(await groupTitles(tray(page))).toEqual([
    `${seeded.prefix} upgrade Postgres`,
    `${seeded.prefix} flaky cart test`,
  ])
  await expect(rowOf(tray(page), seeded.blocked)).toContainText('Asks to run terraform apply')
  await expect(group(page, 'Running').getByRole('heading')).toHaveText(/Running\s*1/)
  await expect(group(page, 'Idle').getByRole('heading')).toHaveText(/Idle\s*4/)
  await expect(rowOf(group(page, 'Idle'), seeded.failing)).toBeVisible()
  await expectNoPrText(main(page))
  for (const id of [seeded.blocked, seeded.running, seeded.plain]) {
    await expectTouchTarget(rowOf(main(page), id), 'agent row')
  }
  await expectTouchTarget(tray(page).getByRole('button', { name: /^Needs you/ }), 'tray header')
  await expectTouchTarget(main(page).getByRole('button', { name: /^Workspace: / }), 'workspace row')
  const band = await tray(page).boundingBox()
  expect(band?.x).toBe(0)
  expect(band?.width).toBe(page.viewportSize()?.width)
  await expect(tray(page)).toHaveCSS('border-top-left-radius', '0px')
  await expect(tray(page)).toHaveCSS('border-left-width', '0px')
  const waiting = await rowOf(tray(page), seeded.blocked).boundingBox()
  const running = await rowOf(group(page, 'Running'), seeded.running).boundingBox()
  expect(waiting?.x).toBe(running?.x)
  expect(waiting?.width).toBe(running?.width)
  await filterList(main(page), `${seeded.prefix} plain`)
  await expect(tray(page)).toHaveCount(0)
  await filterList(main(page), seeded.prefix)
  await expect(rowOf(group(page, 'Running'), seeded.running).locator('[data-agent-tick]')).toBeVisible()
  await expect(rowOf(group(page, 'Running'), seeded.running)).toHaveCSS('background-image', 'none')
  await expectFitsPhone(page, 'Calm agent list')

  await rowOf(group(page, 'Running'), seeded.running).tap()
  await expect.poll(() => hashOf(page)).toBe(`#agents/${seeded.running}`)
})

test("on the phone a group heading's menu puts Archive on every row and one tap archives", async ({ page }) => {
  const seeded = await seedCalmAgents()
  await startCalm(page)
  await mockCalmPrs(page)
  await page.goto('/#agents')
  await filterList(main(page), seeded.prefix)
  const title = `${seeded.prefix} plain idle`
  const archive = main(page).getByRole('button', { name: `Archive ${title}`, exact: true })
  await expect(archive).toBeHidden()
  await listMenuButton(main(page)).tap()
  await page.getByRole('menuitemcheckbox', { name: 'Archive agents' }).tap()
  await expect(archive).toBeVisible()
  await expectTouchTarget(archive, 'Archive', 'both')
  await expectFitsPhone(page, 'Calm agent list with Archive on its rows')
  await (await armed(archive)).tap()
  await expect(main(page).locator(`[data-task-id="${seeded.plain}"]`)).toHaveCount(0)
})

test('the phone tab badge counts requests with the diamond', async ({ page, request }) => {
  await deployingAgent(request, 'Calm phone diamond')
  await startCalm(page)
  await page.goto('/#home')
  const requests = page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: 'Requests', exact: true })
  await expect(requests.locator('[data-section-count] [data-glyph="blocked"]')).toBeVisible()
  await expect(requests).toHaveAccessibleDescription(/waits? on you$/)
  await expectFitsPhone(page, 'Calm tab bar with a count')
})

test('with the Calm layout off the phone list keeps its classic groups', async ({ page }) => {
  const seeded = await seedCalmAgents()
  await page.goto('/#agents')
  await filterList(main(page), seeded.prefix)
  await expect(main(page).getByRole('region', { name: 'Other agents' })).toBeVisible()
  await expect(main(page).locator('[data-tray]')).toHaveCount(0)
  await expect(main(page).locator('[data-glyph]')).toHaveCount(0)
})
