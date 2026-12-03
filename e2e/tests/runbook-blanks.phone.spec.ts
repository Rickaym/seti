import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { screenOf, terminalIn } from './support/terminal.js'
import { clearRunbook, runbookIn } from './support/text-pad.js'

test.afterEach(async ({ request }) => {
  await clearRunbook(request)
})

test('on a phone the form marks blanks as they are typed and lists the names it will ask for', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Menu' }).tap()
  await page.getByRole('dialog').getByRole('button', { name: 'Terminal', exact: true }).tap()
  const terminal = terminalIn(page)
  await expect(screenOf(terminal)).toContainText('$ ')
  await terminal.getByRole('button', { name: 'Runbook' }).tap()
  const runbook = runbookIn(page)
  await runbook.getByRole('button', { name: 'New' }).tap()
  const command = runbook.getByRole('textbox', { name: 'Command' })
  await command.fill('kubectl logs <pod> -n {{namespace}} --since=<sinse> {not} \\<keep>')
  await expect(runbook.getByTestId('command-marks').locator('mark')).toHaveText(['<pod>', '{{namespace}}', '<sinse>'])
  await expect(runbook.getByText('Asks for: pod, namespace, sinse')).toBeVisible()
  const layout = (element: Element) => {
    const style = getComputedStyle(element)
    return [style.fontSize, style.lineHeight, style.fontVariantLigatures, element.clientWidth]
  }
  expect(await runbook.getByTestId('command-marks').evaluate(layout), 'the marks wrap as the field').toEqual(
    await command.evaluate(layout),
  )
  await expectFitsPhone(page, 'runbook form with marks')
})
