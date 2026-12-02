import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { screenOf, terminalIn, terminalInput } from './support/terminal.js'
import { addRunbook, clearRunbook, runbookIn } from './support/text-pad.js'

test.afterEach(async ({ request }) => {
  await clearRunbook(request)
})

test('the terminal bar opens the runbook as a sheet; a tap fills a blank and pastes without running', async ({
  page,
  request,
}) => {
  await addRunbook(request, [
    { command: 'echo phone-$((6*7)) <word>', title: 'Phone answer', tags: ['demo'] },
    { command: 'oc get pods -n example-shop', title: 'Shop pods' },
  ])
  await page.goto('/')
  await page.getByRole('button', { name: 'Menu' }).tap()
  await page.getByRole('dialog').getByRole('button', { name: 'Terminal', exact: true }).tap()
  const terminal = terminalIn(page)
  await expect(terminal.getByText('Connecting...')).toHaveCount(0)
  await expect(screenOf(terminal)).toContainText('$ ')

  await terminal.getByRole('button', { name: 'Runbook' }).tap()
  const runbook = runbookIn(page)
  await expect(runbook.getByRole('option')).toHaveCount(2)
  const viewport = page.viewportSize()
  const edges = async () => {
    const box = await runbook.boundingBox()
    return { width: Math.round(box?.width ?? 0), bottom: Math.round((box?.y ?? 0) + (box?.height ?? 0)) }
  }
  await expect.poll(edges, 'the sheet spans the width and sits on the bottom edge').toEqual({
    width: viewport?.width,
    bottom: viewport?.height,
  })
  await expect(runbook.getByRole('option').first().getByRole('button', { name: 'Edit' })).toBeVisible()
  await expectFitsPhone(page, 'runbook sheet')

  await runbook.getByRole('combobox').fill('phone')
  await expect(runbook.getByRole('option')).toHaveCount(1)
  await runbook.getByRole('option').tap()
  const word = runbook.getByRole('textbox')
  await word.fill('hi')
  await expectFitsPhone(page, 'runbook blanks')
  await runbook.getByRole('button', { name: 'Paste' }).tap()
  await expect(runbook).toHaveCount(0)
  await expect(screenOf(terminal)).toContainText('echo phone-$((6*7)) hi')
  await expect(screenOf(terminal)).not.toContainText('phone-42')
  await terminalInput(terminal).press('Enter')
  await expect(screenOf(terminal)).toContainText('phone-42 hi')
})
