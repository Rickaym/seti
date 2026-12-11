import type { APIRequestContext, Page } from '@playwright/test'
import type { TerminalStatus } from '@seti/shared'
import { tokenColour } from './support/calm-layout.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { sidebarButton, startLayout } from './support/frame.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { run, screenOf, startIdleAgent, terminalIn } from './support/terminal.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')
const list = (page: Page) => main(page).getByRole('list', { name: 'Terminals' })
const running = async (request: APIRequestContext) =>
  (await apiData<TerminalStatus[]>(request, '/terminals')).map((terminal) => terminal.id)

test('with the Calm layout off the terminal shows alone under its classic bar', async ({ page }) => {
  await page.goto('/#home')
  await sidebarButton(page, 'Terminal').click()
  const terminal = terminalIn(page)
  await expect(terminal.getByRole('button', { name: 'Back to agents' })).toBeAttached()
  await expect(terminal.getByRole('button', { name: 'Close terminal' })).toHaveText('')
  await expect(main(page).getByRole('heading', { name: 'Terminals' })).toHaveCount(0)
})

test('the Calm Terminals page lists every terminal with its owner and age, and opens and closes them', async ({
  page,
  request,
}) => {
  await startLayout(page.context(), 'calm')
  const title = unique('Calm terminals agent')
  const id = await startIdleAgent(request, title)
  await page.goto('/#home')
  await sidebarButton(page, 'Terminals').click()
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
  await page.keyboard.press('Control+k')
  await page.getByRole('combobox').fill('New terminal')
  await page.getByRole('option', { name: /New terminal/u }).click()
  await run(terminalIn(page), 'echo calm-agent')
  await expect(screenOf(terminalIn(page))).toContainText('calm-agent')
  await expect.poll(async () => (await running(request)).length).toBe(2)
  await sidebarButton(page, 'Terminals').click()
  const rows = list(page).getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('Home folder')
  await expect(rows.nth(1)).toContainText(title)
  await expect(rows.first()).toContainText(/\d[smh]/u)
  await expect(list(page)).toHaveCSS('border-top-left-radius', '16px')
  const current = sidebarButton(page, 'Terminals')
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
