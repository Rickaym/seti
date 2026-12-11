import type { Page } from '@playwright/test'
import type { Envelope, Task } from '@seti/shared'
import { startCalm } from './support/calm-layout.js'
import { seedChangeRequest } from './support/change-requests.js'
import { PERMISSION_COMMAND, PERMISSION_DONE, PERMISSION_PROMPT } from './support/fake-permission.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')

test('with the Calm layout off the phone permission card keeps its hand', async ({ page, request }) => {
  const response = await request.post('/api/tasks', {
    data: { title: unique('Classic phone permission'), prompt: `Please ${PERMISSION_PROMPT}`, sandbox: false },
  })
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).not.toBeNull()
  await page.goto(`/#agents/${id}`)
  const card = main(page).getByRole('region', { name: 'Permission request for Bash' })
  await expect(card).toContainText(PERMISSION_COMMAND)
  await expect(card.locator('[data-glyph]')).toHaveCount(0)
})

test('the Calm permission card on a phone fits, and Allow is a full touch target that answers', async ({
  page,
  request,
}) => {
  await startCalm(page)
  const response = await request.post('/api/tasks', {
    data: { title: unique('Calm phone permission'), prompt: `Please ${PERMISSION_PROMPT}`, sandbox: false },
  })
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).blocked).not.toBeNull()
  await page.goto(`/#agents/${id}`)
  const card = main(page).getByRole('region', { name: 'Permission request for Bash' })
  await expect(card.locator('[data-glyph="blocked"]')).toBeVisible()
  const allow = card.getByRole('button', { name: 'Allow', exact: true })
  await expectTouchTarget(allow)
  await expectTouchTarget(card.getByRole('button', { name: 'Deny' }))
  await expectFitsPhone(page, 'the Calm permission card')
  await allow.tap()
  await expect(main(page).getByRole('region', { name: 'Transcript' })).toContainText(PERMISSION_DONE)
})

test('a Calm host request on a phone keeps Allow and Deny within reach', async ({ page }) => {
  await startCalm(page)
  const change = { kind: 'allow_host', host: '*.fixtures.example.com', port: 443 }
  const { taskId } = await seedChangeRequest(change, 'Asks for access to *.fixtures.example.com:443')
  await page.goto(`/#agents/${taskId}`)
  const card = main(page).locator('[data-request-card]')
  await expect(card.locator('[data-glyph="blocked"]')).toBeVisible()
  await expectTouchTarget(card.getByRole('button', { name: 'Allow', exact: true }))
  await expectTouchTarget(card.getByRole('button', { name: 'Deny' }))
  await expectFitsPhone(page, 'the Calm host request')
})
