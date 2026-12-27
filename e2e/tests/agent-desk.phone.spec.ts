import { randomUUID } from 'node:crypto'
import { seedIdleAgent } from './support/agent-chrome.js'
import { deskDialog, readDesk } from './support/desks.js'
import { expect, test, toasts } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('the desk editor fits a phone and saves a desk', async ({ page }) => {
  const title = `Phone desk ${randomUUID().slice(0, 6)}`
  const id = await seedIdleAgent(title, { pinned: true })
  await page.goto(`/#agents/${id}`)
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: title, level: 2 })).toBeVisible()
  await main.getByRole('button', { name: 'Agent settings' }).tap()
  const details = page.getByRole('dialog').getByLabel('Agent details')
  await expect(details.getByTestId('desk-summary')).toHaveText('None')
  await details.getByRole('button', { name: 'New' }).tap()

  const dialog = deskDialog(page, title)
  await dialog.getByRole('button', { name: 'Field', exact: true }).tap()
  const label = dialog.getByRole('textbox', { name: 'Field label' })
  await label.pressSequentially('Team')
  await expect(label).toHaveValue('Team')
  await expect(label).toBeFocused()
  await expectTouchTarget(dialog.getByRole('button', { name: 'Remove Team' }))
  await expectFitsPhone(page, 'desk editor')
  await dialog.getByRole('button', { name: 'Save' }).tap()
  await expect(toasts(page).filter({ hasText: 'Desk saved' })).toBeVisible()
  expect((await readDesk(page, id))?.definition.fields).toEqual([
    { id: 'team', label: 'Team', kind: 'short_text', required: true },
  ])
  await details.getByRole('switch', { name: 'Desk on' }).tap()
  await expect(details.getByTestId('desk-summary')).toHaveText('On, 1 action')
})
