import { randomUUID } from 'node:crypto'
import { seedIdleAgent } from './support/agent-chrome.js'
import { deskDialog, deskRow, readDesk } from './support/desks.js'
import { expect, test, toasts } from './support/fixtures.js'
import { pickOption } from './support/select.js'

test('the owner drafts a desk in the agent settings, fixes a refused one and removes it', async ({ page }) => {
  const title = `Onboarding helper ${randomUUID().slice(0, 6)}`
  const id = await seedIdleAgent(title, { pinned: true })
  await page.goto(`/#agents/${id}`)
  await expect(page.getByRole('main').getByRole('heading', { name: title, level: 2 })).toBeVisible()

  const row = await deskRow(page)
  await expect(row.getByTestId('desk-summary')).toHaveText('None')
  await row.getByRole('button', { name: 'New' }).click()
  const dialog = deskDialog(page, title)
  await dialog.getByRole('textbox', { name: 'Intro' }).fill('Your first weeks, one step at a time.')
  await dialog.getByRole('button', { name: 'Field', exact: true }).click()
  await dialog.getByRole('textbox', { name: 'Field label' }).fill('Your question')
  await pickOption(dialog.getByRole('combobox', { name: 'Kind of Your question' }), 'Long text')
  await dialog.getByRole('spinbutton', { name: 'Longest Your question' }).fill('500')
  await dialog
    .getByRole('group', { name: 'Fields of Ask a question' })
    .getByRole('button', { name: 'Your question' })
    .click()
  await dialog.getByRole('textbox', { name: 'Brief' }).fill('Help new joiners through their first two weeks.')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(toasts(page).filter({ hasText: 'Desk saved' })).toBeVisible()

  const saved = await readDesk(page, id)
  expect(saved).toMatchObject({
    revision: 1,
    definition: {
      intro: 'Your first weeks, one step at a time.',
      fields: [{ id: 'your_question', label: 'Your question', kind: 'long_text', max_length: 500, required: true }],
      actions: [{ id: 'ask', label: 'Ask a question', icon: 'question', fields: ['your_question'] }],
    },
  })
  await expect(row.getByTestId('desk-summary')).toHaveText('Draft, 1 action')
  await expect(row.getByTestId('desk-detail')).toHaveText('Revision 1, saved by you')

  await row.getByRole('button', { name: 'Edit' }).click()
  await dialog.getByRole('textbox', { name: 'Action label' }).fill('')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(toasts(page).filter({ hasText: 'actions.0.label' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  expect((await readDesk(page, id))?.revision).toBe(1)

  await row.getByRole('button', { name: 'Remove desk' }).click()
  await page.getByRole('dialog', { name: 'Remove desk' }).getByRole('button', { name: 'Remove' }).click()
  await expect(row.getByTestId('desk-summary')).toHaveText('None')
  expect(await readDesk(page, id)).toBeNull()
})
