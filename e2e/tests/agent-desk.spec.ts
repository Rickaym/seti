import { randomUUID } from 'node:crypto'
import type { AgentDesk } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { seedChangeRequest } from './support/change-requests.js'
import { deskDialog, deskRow, readDesk } from './support/desks.js'
import { apiData, expect, test, toasts } from './support/fixtures.js'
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
  const label = dialog.getByRole('textbox', { name: 'Field label' })
  await label.pressSequentially('Your question')
  await expect(label).toHaveValue('Your question')
  await expect(label).toBeFocused()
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
  await expect(row.getByTestId('desk-summary')).toHaveText('Off, 1 action')
  await expect(row.getByTestId('desk-detail')).toHaveText('Revision 1, saved by you')

  await row.getByRole('switch', { name: 'Desk on' }).click()
  await expect(row.getByTestId('desk-summary')).toHaveText('On, 1 action')
  expect((await apiData<AgentDesk>(page.request, `/tasks/${id}/desk`)).enabled).toBe(true)
  await expect(page.getByRole('main').getByText('Shared desk', { exact: true })).toBeVisible()

  const toggle = row.getByRole('switch', { name: 'Desk on' })
  await toggle.click()
  await expect(page.getByPlaceholder('Message the agent')).toBeAttached()
  await toggle.click()
  await expect(page.getByText('Shared desk', { exact: true })).toBeVisible()
  await expect(page.getByPlaceholder('Message the agent')).toHaveCount(0)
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
  await expect(page.getByText('Shared desk', { exact: true })).toHaveCount(0)
})

test('a desk an agent proposes for itself shows its actions and brief, and Allow saves it', async ({ page }) => {
  const desk = {
    intro: '',
    brief: 'Answer only from the onboarding folder.',
    fields: [
      { id: 'question', label: 'Your question', kind: 'long_text', required: true },
      { id: 'team', label: 'Team', kind: 'choice', required: false, options: ['Platform', 'Payments'] },
    ],
    actions: [
      { id: 'ask', label: 'Ask a question', icon: 'question', hint: 'Anything about joining', fields: ['question'] },
    ],
  }
  const { taskId } = await seedChangeRequest({ kind: 'desk', desk }, "Asks to save this agent's desk")
  const live = { ...desk, brief: 'The brief that runs now.' }
  expect(
    (await page.request.put(`/api/tasks/${taskId}/desk`, { data: { definition: live, revision: null } })).ok(),
  ).toBe(true)
  expect((await page.request.put(`/api/tasks/${taskId}/desk/enabled`, { data: { enabled: true } })).ok()).toBe(true)
  await page.goto(`/#agents/${taskId}`)
  await page.getByRole('main').getByRole('button', { name: 'Review request' }).click()
  const card = page.getByRole('region', { name: /^Change request: / })
  await expect(card).toContainText("Save this agent's desk with 1 action and 2 fields?")
  await expect(card.getByRole('list', { name: 'Proposed actions' })).toContainText('Hint: Anything about joining')
  await expect(card.getByRole('list', { name: 'Proposed fields' })).toContainText(
    'Team (Choice: Platform, Payments, optional)',
  )
  await expect(card.getByRole('list', { name: 'Proposed actions' })).toContainText('Ask a question: Your question')
  await expect(card.getByTestId('desk-proposal-brief')).toHaveText('Answer only from the onboarding folder.')
  await expect(card.getByTestId('desk-proposal-live')).toHaveText(
    "This agent's desk is on: allowing makes this brief live from its next turn",
  )
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await expect(card).toHaveCount(0)
  expect(await readDesk(page, taskId)).toMatchObject({ revision: 2, updated_by: { by: 'user' }, definition: desk })
  expect((await apiData<AgentDesk>(page.request, `/tasks/${taskId}/desk`)).enabled).toBe(true)
})
