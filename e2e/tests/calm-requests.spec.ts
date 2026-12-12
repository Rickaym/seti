import type { APIRequestContext, Locator, Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { startCalm, tokenColour } from './support/calm-layout.js'
import { seedChangeRequest } from './support/change-requests.js'
import { PERMISSION_COMMAND, PERMISSION_DONE, PERMISSION_PROMPT } from './support/fake-permission.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { agentQuestions } from './support/questions.js'
import { setiAsker } from './support/seti-questions.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')
const permission = (page: Page) => main(page).getByRole('region', { name: 'Permission request for Bash' })

async function startBlocked(request: APIRequestContext): Promise<string> {
  const response = await request.post('/api/tasks', {
    data: { title: unique('Calm permission'), prompt: `Please ${PERMISSION_PROMPT}`, sandbox: false },
  })
  expect(response.ok()).toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).not.toBeNull()
  return id
}

/** The card is the one raised, rounded card, marked by the diamond in the attention colour. */
async function expectCalmCard(page: Page, card: Locator): Promise<void> {
  await expect(card).toHaveCSS('border-top-left-radius', '16px')
  const mark = card.locator('[data-glyph="blocked"]').first()
  await expect(mark).toBeVisible()
  await expect(mark).toHaveCSS('color', await tokenColour(page, '--attention'))
  await expect(card).not.toHaveCSS('border-top-color', await tokenColour(page, '--destructive'))
}

test('with the Calm layout off the permission card keeps its hand and its warning frame', async ({ page, request }) => {
  const id = await startBlocked(request)
  await page.goto(`/#agents/${id}`)
  await expect(permission(page)).toContainText(PERMISSION_COMMAND)
  await expect(permission(page).locator('[data-glyph]')).toHaveCount(0)
  await expect(permission(page)).toHaveCSS('border-top-left-radius', '0px')
  await expect(permission(page).locator('svg.lucide-hand')).toHaveCount(1)
})

test('the Calm permission card spends attention on its mark and Allow only, and answers as before', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const id = await startBlocked(request)
  await page.goto(`/#agents/${id}`)
  const card = permission(page)
  await expect(card).toContainText(PERMISSION_COMMAND)
  await expectCalmCard(page, card)
  const allow = card.getByRole('button', { name: 'Allow', exact: true })
  await expect(allow).toHaveCSS('background-color', await tokenColour(page, '--attention'))
  await expect(card.getByRole('button', { name: 'Deny' })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  const always = card.getByRole('button', { name: 'Always' })
  if ((await always.count()) > 0) {
    await expect(card.getByRole('switch')).not.toBeChecked()
    await expect(card.getByText(/^Always adds/)).toBeVisible()
  }
  await allow.click()
  await expect(main(page).getByRole('region', { name: 'Transcript' })).toContainText(PERMISSION_DONE)
  await expect(card).toHaveCount(0)
})

test('a Calm host request is the same card, with Allow in the attention colour as on every request', async ({
  page,
}) => {
  await startCalm(page)
  const change = { kind: 'allow_host', host: '*.fixtures.example.com', port: 443 }
  const { taskId, title } = await seedChangeRequest(change, 'Asks for access to *.fixtures.example.com:443')
  await page.goto(`/#agents/${taskId}`)
  const card = main(page).locator('[data-request-card]')
  await expect(card).toContainText('*.fixtures.example.com')
  await expectCalmCard(page, card)
  const allow = card.getByRole('button', { name: 'Allow', exact: true })
  await expect(allow).toHaveCSS('background-color', await tokenColour(page, '--attention'))
  await expect(card.getByRole('switch', { name: 'All agents' })).toHaveAttribute('aria-checked', 'false')
  expect(title).not.toBe('')
})

test('Calm questions sit in the same card with options to pick and Submit as the answer', async ({ page, request }) => {
  await startCalm(page)
  const asker = await setiAsker(request, 'Calm asker')
  await page.goto(`/#agents/${asker.id}`)
  const form = agentQuestions(page, asker)
  await expect(form).toBeVisible()
  const card = main(page).locator('div', { has: form }).last()
  await expect(card).toHaveCSS('border-top-left-radius', '16px')
  const submit = main(page).getByRole('button', { name: 'Submit', exact: true })
  await form.getByRole('radio').first().click()
  await expect(submit).toHaveCSS('background-color', await tokenColour(page, '--attention'))
  await submit.click()
  await expect(form).toHaveCount(0)
})
