import type { Locator, Page } from '@playwright/test'
import { seedIdleAgent } from './support/agent-chrome.js'
import { agentHeader } from './support/calm-header.js'
import { agentPanel, expectTab, panelTab, terminalTabs } from './support/calm-panel.js'
import { newShell } from './support/drawer-terminal.js'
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

/** The panel's one header: the row that holds its view switcher. */
const panelHeader = (page: Page) => agentPanel(page).getByRole('tablist', { name: 'Panel tabs' }).locator('xpath=..')

const boxOf = async (locator: Locator) => {
  const box = await locator.boundingBox()
  if (box === null) {
    throw new Error('the element is not laid out')
  }
  return box
}

test('with Terminal shown the panel keeps one header and session actions below the shell', async ({ page }) => {
  await page.goto(`/#agents/${await seedIdleAgent(unique('One header'))}`)
  await button(page, 'Terminal').click()
  await expectTab(page, 'Terminal')
  const panel = agentPanel(page)
  const row = agentPanel(page).locator('[data-slot=terminal-controls]')
  await expect(panelHeader(page).getByRole('tab')).toHaveText(['terminal', 'diff', 'files', ''])
  const initial = await boxOf(panel)
  await panel.getByRole('button', { name: 'Expand panel' }).click()
  expect((await boxOf(panel)).width).toBeGreaterThan(initial.width)
  await panel.getByRole('button', { name: 'Restore panel width' }).click()
  expect((await boxOf(panel)).width).toBeCloseTo(initial.width, 0)
  await expectHint(page, panelTab(page, 'Terminal'), 'Terminal (Ctrl+`)')
  const resting = await boxOf(row)
  await expect(row.getByRole('button', { name: 'New terminal' })).toBeVisible()

  for (const name of ['Home', 'Home 2', 'Home 3']) {
    await newShell(page, row, 'Home')
    await expect(terminalTabs(page).last()).toHaveText(name)
  }
  await expect(row.getByRole('tablist', { name: 'Terminals' }).getByRole('tab')).toHaveCount(3)
  await run(panel, 'echo one-header-$((2+2))')
  await expect(screenOf(panel)).toContainText('one-header-4')
  const [shown, screen] = await Promise.all([boxOf(row), boxOf(panel.locator('.xterm'))])
  expect(shown.height, 'the header keeps its height').toBeCloseTo(resting.height, 0)
  expect(shown.y).toBeGreaterThanOrEqual(screen.y + screen.height - 1)

  await row.getByRole('button', { name: 'More terminal actions' }).click()
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const name = row.getByRole('textbox', { name: 'Terminal name' })
  await expect(name).toBeVisible()
  expect((await boxOf(row)).height, 'renaming keeps the row one line').toBeCloseTo(resting.height, 0)
  await name.fill('build')
  await name.press('Enter')
  await expect(name).toHaveCount(0)
  await expect(terminalTabs(page)).toHaveText(['Home', 'Home 2', 'build'])

  await row.getByRole('button', { name: 'Close terminal' }).click()
  await expect(terminalTabs(page)).toHaveText(['Home', 'Home 2'])
  await panelTab(page, 'Terminal').focus()
  await page.keyboard.press('ArrowRight')
  await expect(panelTab(page, 'Diff')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(panelTab(page, 'Files')).toBeFocused()
  await page.keyboard.press('Enter')
  await expectTab(page, 'Files')
  await expect(panelHeader(page).getByText('files', { exact: true })).toBeVisible()
  await expect(row.getByRole('tablist', { name: 'Terminals' })).toHaveCount(0)
})

test("a narrow panel's footer scrolls its many terminals and keeps New and the actions in reach", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 700 })
  await page.goto(`/#agents/${await seedIdleAgent(unique('Many terminals'))}`)
  await button(page, 'Terminal').click()
  await expectTab(page, 'Terminal')
  const row = agentPanel(page).locator('[data-slot=terminal-controls]')
  const resting = await boxOf(row)
  for (let shell = 0; shell < 6; shell += 1) {
    await newShell(page, row, 'Home')
  }
  await expect(terminalTabs(page)).toHaveCount(6)
  const strip = row.getByRole('tablist', { name: 'Terminals' })
  expect(await strip.evaluate((node) => node.scrollWidth > node.clientWidth), 'the tabs scroll').toBe(true)
  expect((await boxOf(row)).height).toBeCloseTo(resting.height, 0)
  await expect(terminalTabs(page).last()).toHaveAttribute('aria-selected', 'true')
  const [tabs, picked] = await Promise.all([boxOf(strip), boxOf(terminalTabs(page).last())])
  expect(picked.x + picked.width, 'the shown terminal scrolls into view').toBeLessThanOrEqual(tabs.x + tabs.width + 0.5)
  const panel = await boxOf(agentPanel(page))
  for (const name of ['New terminal', 'More terminal actions', 'Close panel']) {
    const shown = await boxOf(agentPanel(page).getByRole('button', { name, exact: true }))
    expect(shown.x + shown.width, name).toBeLessThanOrEqual(panel.x + panel.width + 0.5)
  }
  await page.screenshot({ path: test.info().outputPath('panel-header-overflow.png') })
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
