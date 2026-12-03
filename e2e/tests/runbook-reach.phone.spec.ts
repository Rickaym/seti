import { expect, test } from './support/fixtures.js'
import { screenOf, terminalIn, terminalInput } from './support/terminal.js'
import { runbookIn } from './support/text-pad.js'

test('with a keyboard on a phone, Ctrl+Shift+Y (Cmd on Apple) opens the runbook sheet from the terminal and from nowhere', async ({
  page,
}) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Menu' }).tap()
  await page.getByRole('dialog').getByRole('button', { name: 'Terminal', exact: true }).tap()
  const terminal = terminalIn(page)
  await expect(screenOf(terminal)).toContainText('$ ')
  await expect(terminal.getByRole('button', { name: 'Runbook' })).toBeVisible()
  const apple = await page.evaluate(() => /iPhone|iPad|Mac/u.test(navigator.userAgent))
  const chord = apple ? 'Meta+Shift+Y' : 'Control+Shift+Y'
  await terminalInput(terminal).focus()
  await page.keyboard.press(chord)
  const runbook = runbookIn(page)
  await expect(runbook).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(runbook).toHaveCount(0)
  await expect(terminalInput(terminal)).toHaveValue('')

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
  })
  await page.keyboard.press(chord)
  await expect(runbook).toBeVisible()
})
