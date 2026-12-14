import type { Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { agentHeader } from './support/calm-header.js'
import { agentPanel, expectTab, panelTab, terminalTabs } from './support/calm-panel.js'
import { expect, test, unique } from './support/fixtures.js'
import { runCommand } from './support/frame.js'
import { expectHint } from './support/hint.js'
import { run, runningTerminals, screenOf, stopAllTerminals } from './support/terminal.js'

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

const button = (page: Page, name: 'Files' | 'Diff' | 'Terminal') =>
  agentHeader(page).getByRole('button', { name, exact: true })

const paletteOptions = async (page: Page, query: string): Promise<string[]> => {
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill(`>${query}`)
  await expect(palette.getByRole('option').first()).toBeVisible()
  const names = await palette.getByRole('option').allInnerTexts()
  await page.keyboard.press('Escape')
  await expect(palette).toHaveCount(0)
  return names
}

test("the header's Terminal button opens the drawer on Terminal with no shell, switches tabs and closes it", async ({
  page,
  request,
}) => {
  const title = unique('Header terminal')
  await page.goto(`/#agents/${await seedIdleAgent(title)}`)
  const terminal = button(page, 'Terminal')
  await expect(terminal).toHaveAttribute('aria-pressed', 'false')
  await expect(terminal).toHaveAttribute('aria-keyshortcuts', 'Control+`')
  await expectHint(page, terminal, 'Terminal (Ctrl+`)')

  await terminal.click()
  await expectTab(page, 'Terminal')
  await expect(terminal).toHaveAttribute('aria-pressed', 'true')
  await expect(agentPanel(page).getByText('No terminal is open.')).toBeVisible()
  await expect(terminalTabs(page)).toHaveCount(0)
  expect(await runningTerminals(request), 'opening the tab starts no shell').toEqual([])
  const tools = agentHeader(page).locator('[data-slot="tools"]').getByRole('button')
  const names = await tools.evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))
  expect(names.filter((name) => ['Files', 'Diff', 'Terminal'].includes(name ?? ''))).toEqual(['Terminal'])
  const [bar, strip] = await Promise.all([
    agentHeader(page).boundingBox(),
    agentPanel(page).getByRole('tablist', { name: 'Panel tabs' }).locator('xpath=..').boundingBox(),
  ])
  expect(Math.abs((strip?.y ?? 0) - (bar?.y ?? 1))).toBeLessThanOrEqual(1)
  expect(Math.abs((strip?.height ?? 0) - (bar?.height ?? 1))).toBeLessThanOrEqual(1)

  await panelTab(page, 'Files').click()
  await expectTab(page, 'Files')
  await expect(terminal).toHaveAttribute('aria-pressed', 'false')
  await terminal.click()
  await expectTab(page, 'Terminal')
  await terminal.click()
  await expect(agentPanel(page)).toHaveCount(0)
  await expect(terminal).toHaveAttribute('aria-pressed', 'false')
  await expect(button(page, 'Files')).toBeVisible()
  await expect(button(page, 'Diff')).toBeVisible()

  await page.keyboard.press('Control+Backquote')
  await expectTab(page, 'Terminal')
  await page.keyboard.press('Control+Backquote')
  await expect(agentPanel(page)).toHaveCount(0)
  await runCommand(page, 'Terminal')
  await expectTab(page, 'Terminal')
  expect(await runningTerminals(request)).toEqual([])
})

test('the Terminal button stays in a narrow header beside an open drawer', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await page.goto(`/#agents/${await seedIdleAgent(unique('Narrow header terminal'))}`)
  await button(page, 'Terminal').click()
  await expectTab(page, 'Terminal')
  const [header, shown] = await Promise.all([agentHeader(page).boundingBox(), button(page, 'Terminal').boundingBox()])
  if (header === null || shown === null) {
    throw new Error('the header or its Terminal button is not laid out')
  }
  expect(shown.width).toBeGreaterThanOrEqual(27)
  expect(shown.x).toBeGreaterThanOrEqual(header.x)
  expect(shown.x + shown.width).toBeLessThanOrEqual(header.x + header.width)
  await expect(panelTab(page, 'Terminal')).toBeVisible()
})

test('the palette offers Terminal only on an open agent, and no New terminal', async ({ page }) => {
  await page.goto('/#home')
  expect(await paletteOptions(page, 'terminal')).not.toContainEqual(expect.stringMatching(/^(New )?[Tt]erminal/u))
  await page.goto(`/#agents/${await seedIdleAgent(unique('Palette terminal'))}`)
  await expect(button(page, 'Terminal')).toBeVisible()
  const names = await paletteOptions(page, 'terminal')
  expect(names.filter((name) => name.startsWith('Terminal'))).toHaveLength(1)
  expect(names).not.toContainEqual(expect.stringMatching(/^New terminal/u))
})

test("an old link to the Terminals page or a terminal lands on the terminal's agent, else Home", async ({ page }) => {
  const id = await seedIdleAgent(unique('Old link agent'))
  await page.goto('/#agents/terminal')
  await expect(page).toHaveURL(/#home$/u)
  const kept = crypto.randomUUID()
  await page.evaluate(
    ([terminal, task]) => {
      localStorage.setItem('seti.terminals', JSON.stringify({ terminals: [{ id: terminal, name: 'Kept', task }] }))
    },
    [kept, id],
  )
  await page.goto('about:blank')
  await page.goto(`/#agents/terminal/${kept}`)
  await expect(page).toHaveURL(new RegExp(`#agents/${id}$`, 'u'))
  await page.goto(`/#agents/terminal/${crypto.randomUUID()}`)
  await expect(page).toHaveURL(/#home$/u)
  await page.reload()
  await expect(page).toHaveURL(/#home$/u)
})

test("the Doctor's Terminal opens the home folder's terminals with no agent's drawer", async ({ page, request }) => {
  await page.goto('/#home')
  await runCommand(page, 'Doctor')
  const doctor = page.getByRole('dialog', { name: 'Doctor' })
  await doctor.getByRole('button', { name: 'Terminal' }).click()
  await expect(doctor).toHaveCount(0)
  const host = page.getByRole('dialog', { name: 'Home terminal' })
  await expect(host.getByRole('tablist', { name: 'Terminals' }).getByRole('tab')).toHaveText(['Home'])
  await run(host, 'echo doctor-$((4+5))')
  await expect(screenOf(host)).toContainText('doctor-9')
  await host.getByRole('button', { name: 'Close terminal' }).click()
  await expect(host.getByText('No terminal is open.')).toBeVisible()
  await expect.poll(async () => runningTerminals(request)).toEqual([])
})
