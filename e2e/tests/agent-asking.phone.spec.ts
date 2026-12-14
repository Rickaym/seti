import type { Envelope, MessagePage, Task } from '@seti/shared'
import { paths } from './support/env.js'
import { ASK_PROMPT, CHOICE_OPTIONS, CHOICE_PROMPT } from './support/fake-replies.js'
import { apiData, expect, test, unique } from './support/fixtures.js'
import { needsYouList } from './support/frame.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('an agent asking a question sits in Needs you on the phone and says so in its header', async ({
  page,
  request,
}) => {
  const response = await request.post('/api/tasks', {
    data: { title: unique('Phone asking'), prompt: `Please ${ASK_PROMPT}`, sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).asking).toBe(true)

  await page.goto('/#agents')
  const row = needsYouList(page).locator(`[data-task-id="${id}"]`)
  await expect(row.getByRole('img', { name: 'asks you' })).toBeVisible()
  await row.getByRole('button').first().tap()
  const header = page.getByTestId('agent-header')
  await expect(header.getByRole('img', { name: 'asks you' })).toBeVisible()
  await expectFitsPhone(page, 'agent asking a question')
})

test('quick replies show the whole answer in up to two lines and send it on a tap', async ({ page, request }) => {
  const long = CHOICE_OPTIONS[1]
  const response = await request.post('/api/tasks', {
    data: { title: unique('Phone choice'), prompt: `Please ${CHOICE_PROMPT}`, cwd: paths.checkout, sandbox: false },
  })
  expect(response.ok(), 'POST /api/tasks').toBe(true)
  const { id } = ((await response.json()) as Envelope<Task>).data
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).asking).toBe(true)

  await page.goto('/#agents')
  const row = needsYouList(page).locator(`[data-task-id="${id}"]`)
  await expect(row).toContainText('Asked in its reply')
  await row.getByRole('button').first().tap()

  const replies = page.getByRole('main').getByRole('group', { name: 'Quick replies' })
  await expect(replies.getByRole('button')).toHaveCount(4)
  for (const button of await replies.getByRole('button').all()) {
    await expectTouchTarget(button, 'a quick reply is a touch target')
  }
  const label = replies.getByRole('button', { name: long }).locator('span')
  await expect(label).toHaveCSS('-webkit-line-clamp', '2')
  expect(await label.evaluate((el) => el.textContent)).toBe(long)
  await expectFitsPhone(page, 'quick replies under a question')

  await expect(async () => {
    await replies.getByRole('button', { name: long }).tap({ timeout: 1000 })
    await expect(replies).toHaveCount(0, { timeout: 2000 })
  }, 'the view settles after it opens').toPass()
  await expect(page.getByRole('main').getByText('Done.', { exact: true })).toBeVisible()
  await expect.poll(async () => (await apiData<Task>(request, `/tasks/${id}`)).asking).toBe(false)
  const prompts = (await apiData<MessagePage>(request, `/tasks/${id}/messages`)).messages.flatMap((message) =>
    message.kind === 'prompt' ? [message.payload.text] : [],
  )
  expect(prompts.at(-1)).toBe(long)
  await expect(replies).toHaveCount(0)
})
