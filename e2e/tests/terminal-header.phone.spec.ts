import { seedIdleAgent } from './support/agent-chrome.js'
import { agentHeader } from './support/calm-header.js'
import { agentPanel, expectTab, panelTab, terminalTabs } from './support/calm-panel.js'
import { newShell } from './support/drawer-terminal.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { run, runningTerminals, screenOf, stopAllTerminals } from './support/terminal.js'

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

test("on a phone Terminal leads the agent's actions and opens the Terminal tab with no shell", async ({
  page,
  request,
}) => {
  await page.goto(`/#agents/${await seedIdleAgent(unique('Phone header terminal'))}`)
  await expect(agentHeader(page).getByRole('button', { name: 'Terminal', exact: true })).toHaveCount(0)
  await agentHeader(page).getByRole('button', { name: 'More actions' }).tap()
  const rows = page.getByRole('dialog', { name: 'Agent actions' }).getByRole('button')
  await expect(rows.first()).toHaveText('Terminal')
  await expectTouchTarget(rows.first(), 'Terminal row', 'both')
  await rows.first().tap()
  await expectTab(page, 'Terminal')
  const panel = agentPanel(page)
  await expect(panel.getByText('No terminal is open.')).toBeVisible()
  expect(await runningTerminals(request), 'opening the tab starts no shell').toEqual([])
  await expectTouchTarget(panel.getByRole('button', { name: 'New terminal' }))
  await expectFitsPhone(page, 'an empty Terminal tab')

  await newShell(page, panel, 'Home')
  await expect(terminalTabs(page)).toHaveText(['Home'])
  const bar = panel.locator('[data-slot="page-bar"]')
  await expect(bar.getByRole('tablist', { name: 'Panel tabs' })).toBeVisible()
  await expectTouchTarget(panelTab(page, 'Files'))
  const strip = panel.getByRole('tablist', { name: 'Terminals' })
  const [head, tabs] = await Promise.all([bar.boundingBox(), strip.locator('xpath=../..').boundingBox()])
  const headEnd = (head?.y ?? 0) + (head?.height ?? 0)
  expect(Math.abs((tabs?.y ?? 0) - headEnd), 'the terminals take the one row under the bar').toBeLessThanOrEqual(1)
  await expectTouchTarget(panel.getByRole('button', { name: 'More terminal actions' }))
  await run(panel, 'echo phone-header-$((3+3))')
  await expect(screenOf(panel)).toContainText('phone-header-6')
  await expectFitsPhone(page, 'a Terminal tab with a shell')
  await panel.getByRole('button', { name: 'Back to the chat' }).tap()
  await expect(panel).toHaveCount(0)
})
