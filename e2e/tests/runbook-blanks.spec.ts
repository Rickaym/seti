import { apiData, expect, test } from './support/fixtures.js'
import { screenOf, terminalButton, terminalIn } from './support/terminal.js'
import { clearRunbook, runbookIn } from './support/text-pad.js'

test.afterEach(async ({ request }) => {
  await clearRunbook(request)
})

test('the form marks blanks as they are typed and lists them; the fill step marks them; an escaped one pastes as typed', async ({
  page,
  request,
}) => {
  await page.goto('/#settings')
  await terminalButton(page).click()
  const terminal = terminalIn(page)
  await expect(screenOf(terminal)).toContainText('$ ')
  await terminal.getByRole('button', { name: 'Runbook' }).click()
  const runbook = runbookIn(page)
  await runbook.getByRole('button', { name: 'New' }).click()
  const command = runbook.getByRole('textbox', { name: 'Command' })
  const marks = runbook.getByTestId('command-marks').locator('mark')
  await expect(runbook.getByText('No blanks.')).toBeVisible()

  await command.pressSequentially('echo <name> <namez')
  await expect(marks).toHaveText(['<name>'])
  await expect(runbook.getByText('Asks for: name')).toBeVisible()
  await command.pressSequentially('> {{ tag }} {single} ${HOME} \\<b> cat <<EOF>x')
  await expect(marks).toHaveText(['<name>', '<namez>', '{{ tag }}'])
  await expect(runbook.getByText('Asks for: name, namez, tag')).toBeVisible()
  const copy = await runbook.getByTestId('command-marks').evaluate((element) => element.textContent)
  expect(copy, 'the marks copy the text as typed, escapes included').toBe(`${await command.inputValue()} `)
  const field = await command.boundingBox()
  const first = await marks.first().boundingBox()
  expect(first, 'the mark lies over the text it marks').not.toBeNull()
  expect(first?.y ?? 0).toBeGreaterThan(field?.y ?? 0)
  expect((first?.y ?? 0) + (first?.height ?? 0)).toBeLessThan((field?.y ?? 0) + (field?.height ?? 0))

  await runbook.getByRole('textbox', { name: 'Title' }).fill('Blanks')
  await runbook.getByRole('button', { name: 'Save' }).click()
  const commands = async () =>
    (await apiData<{ entries: { command: string }[] }>(request, '/mods/text-pad/runbook')).entries.map(
      (entry) => entry.command,
    )
  await expect.poll(commands).toEqual(['echo <name> <namez> {{ tag }} {single} ${HOME} \\<b> cat <<EOF>x'])

  await runbook.getByRole('combobox').fill('blanks')
  await page.keyboard.press('Enter')
  const fill = runbook.getByRole('form', { name: 'Fill in Blanks' })
  const preview = fill.locator('pre mark')
  await expect(preview).toHaveText(['<name>', '<namez>', '{{ tag }}'])
  await fill.getByRole('textbox').first().fill('one')
  await expect(preview).toHaveText(['one', '<namez>', '{{ tag }}'])
  await fill.getByRole('textbox').nth(1).fill('two')
  await fill.getByRole('textbox').nth(2).fill('three')
  await expect(fill.locator('pre')).toHaveText('echo one two three {single} ${HOME} <b> cat <<EOF>x')
  await page.keyboard.press('Enter')
  await expect(screenOf(terminal)).toContainText('echo one two three {single} ${HOME} <b> cat <<EOF>x')
})
