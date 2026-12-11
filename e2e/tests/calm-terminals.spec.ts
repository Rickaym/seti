import type { Page } from '@playwright/test'
import { tokenColour } from './support/calm-layout.js'
import { agentPanel } from './support/calm-panel.js'
import { expect, test, unique } from './support/fixtures.js'
import { sidebarButton, startLayout } from './support/frame.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { run, runningTerminals, screenOf, startIdleAgent, stopAllTerminals, terminalIn } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')
const list = (page: Page) => main(page).getByRole('list', { name: 'Terminals' })
const running = runningTerminals

test.beforeEach(async ({ request }) => {
  await stopAllTerminals(request)
})

test('with the Calm layout off the terminal shows alone under its classic bar', async ({ page }) => {
  await page.goto('/#home')
  await sidebarButton(page, 'Terminal').click()
  const terminal = terminalIn(page)
  await expect(terminal.getByRole('button', { name: 'Switch terminal' })).toBeVisible()
  await expect(terminal.getByRole('button', { name: 'Terminals', exact: true })).toHaveCount(0)
  await expect(terminal.getByRole('button', { name: 'Close terminal' })).toHaveText('')
  await expect(main(page).getByRole('heading', { name: 'Terminals' })).toHaveCount(0)
})

test('the Calm Terminals page lists every terminal with its owner and age, and opens and closes them', async ({
  page,
  request,
}) => {
  await startLayout(page.context(), 'calm')
  const title = unique('Calm shells agent')
  const id = await startIdleAgent(request, title)
  await page.goto('/#home')
  await sidebarButton(page, 'Terminals', { exact: true }).click()
  await expect(page).toHaveURL(/#agents\/terminal$/u)
  await expect(main(page).getByRole('heading', { name: 'Terminals', level: 1 })).toBeVisible()
  await expect(main(page)).toContainText('No terminals are open.')

  await main(page).getByRole('button', { name: 'New terminal' }).click()
  await expect(page).toHaveURL(/#agents\/terminal\/[\w-]+$/u)
  const terminal = terminalIn(page)
  await run(terminal, 'echo calm-home')
  await expect(screenOf(terminal)).toContainText('calm-home')
  await expect(terminal.getByText('Home folder')).toBeVisible()
  await expect(terminal.getByRole('button', { name: 'Close terminal' })).toHaveText('Close')

  await page.goto(`/#agents/${id}`)
  await main(page).getByRole('button', { name: 'Terminal', exact: true }).click()
  await run(agentPanel(page), 'echo calm-agent')
  await expect(screenOf(agentPanel(page))).toContainText('calm-agent')
  await expect.poll(async () => (await running(request)).length).toBe(2)
  await sidebarButton(page, 'Terminals', { exact: true }).click()
  const rows = list(page).getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Home folder')
  await expect(rows.nth(1)).toContainText(title)
  await expect(rows.first()).toContainText(/\d[smh]/u)
  await expect(list(page)).toHaveCSS('border-top-left-radius', '16px')
  const current = sidebarButton(page, 'Terminals', { exact: true })
  await expect(current).toHaveAttribute('aria-current', 'page')
  await expect(main(page).getByRole('button', { name: 'New terminal' })).toHaveCSS(
    'background-color',
    await tokenColour(page, '--primary'),
  )

  await rows
    .first()
    .getByRole('button', { name: /^Open / })
    .click()
  await expect(screenOf(terminalIn(page))).toContainText('calm-home')
  await terminalIn(page).getByRole('button', { name: 'Terminals', exact: true }).click()
  await rows
    .nth(1)
    .getByRole('button', { name: /^Close / })
    .click()
  await expect(rows).toHaveCount(1)
  await rows
    .first()
    .getByRole('button', { name: /^Close / })
    .click()
  await expect(main(page)).toContainText('No terminals are open.')
  await expect.poll(async () => running(request)).toEqual([])
})
