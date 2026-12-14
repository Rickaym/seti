import type { Locator, Page } from '@playwright/test'
import { agentPanel } from './support/calm-panel.js'
import { apiData, expect, test } from './support/fixtures.js'
import { screenOf, terminalIn, typedInput, openHomeTerminal, openTerminalTab } from './support/terminal.js'
import { addRunbook, clearPad, clearRunbook, padText, runbookIn, savePad } from './support/text-pad.js'

test.afterEach(async ({ request }) => {
  await clearRunbook(request)
  await clearPad(request)
})

/** A terminal shown alone with its shell prompting, focused for typing. */
async function openTerminal(page: Page): Promise<Locator> {
  await page.goto('/#settings')
  await openHomeTerminal(page)
  const terminal = terminalIn(page)
  await expect(terminal.getByText('Connecting...')).toHaveCount(0)
  await expect(screenOf(terminal)).toContainText('$ ')
  await terminal.locator('.xterm-helper-textarea').focus()
  return terminal
}

test('Ctrl+Shift+Y opens the runbook from a terminal; a new command is found by typing and pastes without running', async ({
  page,
}) => {
  const terminal = await openTerminal(page)
  const sent = typedInput(page)
  await page.keyboard.press('Control+Shift+Y')
  const runbook = runbookIn(page)
  await expect(runbook.getByRole('combobox')).toBeFocused()
  await expect(runbook.getByText('No commands yet.')).toBeVisible()
  expect(sent, 'the shell never got the chord').toEqual([])

  await runbook.getByRole('button', { name: 'New' }).click()
  await runbook.getByRole('textbox', { name: 'Title' }).fill('The answer')
  await runbook.getByRole('textbox', { name: 'Command' }).fill('echo runbook-$((40+2))')
  await runbook.getByRole('textbox', { name: 'Tags' }).fill('math, demo')
  await runbook.getByRole('button', { name: 'Save' }).click()
  const search = runbook.getByRole('combobox')
  await expect(search).toBeFocused()
  await search.fill('answ')
  await expect(runbook.getByRole('option')).toHaveCount(1)
  await expect(runbook.getByRole('option')).toContainText('echo runbook-$((40+2))')
  await search.fill('demo math')
  await expect(runbook.getByRole('option')).toHaveCount(1)
  await search.fill('helm')
  await expect(runbook.getByText('No command matches.')).toBeVisible()

  await search.fill('answer')
  await page.keyboard.press('Enter')
  await expect(runbook).toHaveCount(0)
  await expect(screenOf(terminal)).toContainText('echo runbook-$((40+2))')
  expect(sent.join(''), 'the paste carries no Enter').not.toMatch(/[\r\n]/u)
  await expect(screenOf(terminal)).not.toContainText('runbook-42')
  await expect(terminal.locator('.xterm-helper-textarea')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(screenOf(terminal)).toContainText('runbook-42')
})

test('the terminal bar opens it; blanks ask for values, which this device remembers', async ({ page, request }) => {
  await addRunbook(request, [{ command: 'echo hello-<name> {{count}}', title: 'Greet' }])
  const terminal = await openTerminal(page)
  await terminal.getByRole('button', { name: 'Runbook' }).click()
  const runbook = runbookIn(page)
  await runbook.getByRole('combobox').fill('greet')
  await page.keyboard.press('Enter')
  const fill = runbook.getByRole('form', { name: 'Fill in Greet' })
  const name = fill.getByRole('textbox').first()
  await expect(name).toBeFocused()
  await name.fill('world')
  await fill.getByRole('textbox').nth(1).fill('3')
  await expect(fill.locator('pre')).toHaveText('echo hello-world 3')
  await page.keyboard.press('Enter')
  await expect(runbook).toHaveCount(0)
  await expect(screenOf(terminal)).toContainText('echo hello-world 3')
  await page.keyboard.press('Control+u')

  await page.keyboard.press('Control+Shift+Y')
  await page.keyboard.press('Enter')
  await expect(runbookIn(page).getByRole('textbox').first()).toHaveValue('world')
})

test('several lines paste as one bracketed paste that runs only on Enter', async ({ page, request }) => {
  await addRunbook(request, [{ command: 'echo first-$((1+1))\necho second-$((2+2))', title: 'Two lines' }])
  const terminal = await openTerminal(page)
  await page.keyboard.press('Control+Shift+Y')
  await expect(runbookIn(page).getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(screenOf(terminal)).toContainText('echo second-$((2+2))')
  await expect(screenOf(terminal)).not.toContainText('first-2')
  await page.keyboard.press('Enter')
  await expect(screenOf(terminal)).toContainText('second-4')
  await expect(screenOf(terminal)).toContainText('first-2')
})

test('a terminal out of sight takes no paste: the runbook copies the command instead', async ({ page, request }) => {
  await addRunbook(request, [{ command: 'echo hidden-$((5+5))', title: 'Hidden' }])
  await openTerminal(page)
  const sent = typedInput(page)
  await agentPanel(page).getByRole('button', { name: 'Close panel' }).click()
  await expect(agentPanel(page)).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await page.keyboard.type('>runbook')
  await page.keyboard.press('Enter')
  await expect(runbookIn(page).getByRole('option')).toHaveCount(1)
  await page.keyboard.press('Enter')
  await expect(runbookIn(page)).toHaveCount(0)

  await openTerminalTab(page)
  await expect(screenOf(terminalIn(page))).toContainText('$ ')
  await expect(screenOf(terminalIn(page))).not.toContainText('hidden-')
  expect(sent, 'the hidden shell got nothing').toEqual([])
})

test('Import pad lists the commands in the pad to tick, and leaves the pad as it is', async ({ page, request }) => {
  const text = [
    'Cluster notes',
    '- buy milk',
    '',
    '# Pods in the example shop',
    'oc get pods -n example-shop',
    'Restart the web app:',
    '- `kubectl rollout restart deploy/web -n example-shop`',
  ].join('\n')
  await savePad(request, text)
  await addRunbook(request, [{ command: 'oc get pods -n example-shop' }])
  await openTerminal(page)
  await page.keyboard.press('Control+k')
  await page.keyboard.type('>runbook')
  await page.keyboard.press('Enter')
  const runbook = runbookIn(page)
  await runbook.getByRole('button', { name: 'More runbook actions' }).click()
  await page.getByRole('menuitem', { name: 'Import pad' }).click()
  const found = runbook.getByRole('region', { name: 'Import from pad' }).getByRole('checkbox')
  await expect(found).toHaveCount(2)
  await expect(found.first()).toHaveAttribute('aria-checked', 'false')
  await expect(found.first()).toContainText('Already in the runbook')
  await expect(found.nth(1)).toHaveAttribute('aria-checked', 'true')
  await expect(found.nth(1)).toContainText('Restart the web app')
  await runbook.getByRole('button', { name: 'Add 1' }).click()
  await expect(runbook.getByRole('option')).toHaveCount(2)
  await expect(runbook.getByRole('option').filter({ hasText: 'Restart the web app' })).toHaveCount(1)
  expect(await padText(request)).toBe(text)
})

test('a command that looks like it holds a secret is flagged, and can take a <token> blank instead', async ({
  page,
  request,
}) => {
  const token = ['sha256', '~', 'Q1w2E3r4T5y6'.repeat(4)].join('')
  await openTerminal(page)
  await page.keyboard.press('Control+Shift+Y')
  const runbook = runbookIn(page)
  const command = runbook.getByRole('textbox', { name: 'Command' })
  await runbook.getByRole('button', { name: 'New' }).click()
  await command.fill(`oc login --token=${token} --server=https://api.example.test:6443`)
  await runbook.getByRole('button', { name: 'Save' }).click()
  await expect(runbook.getByRole('alert')).toContainText('Looks like a secret (OpenShift token)')
  await runbook.getByRole('button', { name: 'Use <token>' }).click()
  await expect(command).toHaveValue('oc login --token=<token> --server=https://api.example.test:6443')
  await runbook.getByRole('button', { name: 'Save' }).click()

  await runbook.getByRole('button', { name: 'New' }).click()
  await command.fill(`oc login --token=${token}`)
  await runbook.getByRole('button', { name: 'Save' }).click()
  await runbook.getByRole('button', { name: 'Save anyway' }).click()
  const secrets = async () =>
    (await apiData<{ entries: { secret: boolean }[] }>(request, '/mods/text-pad/runbook')).entries.map(
      (entry) => entry.secret,
    )
  await expect.poll(secrets).toEqual([false, true])
  const secretRow = runbook.getByRole('option').filter({ hasText: 'oc login --token=****' })
  const otherRow = runbook.getByRole('option').filter({ hasText: '<token>' })
  await otherRow.hover()
  await expect(secretRow.getByText('oc login --token=****')).toBeVisible()
  await expect(secretRow.getByText(token)).toBeHidden()
  await secretRow.hover()
  await expect(secretRow.getByText(token)).toBeVisible()
})
