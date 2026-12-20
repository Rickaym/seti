import { randomUUID } from 'node:crypto'
import type { MessagePage } from '@seti/shared'
import { seedIdleAgent } from './support/agent-chrome.js'
import { apiData, expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const DESK = {
  intro: '',
  brief: 'Help new joiners.',
  fields: [{ id: 'question', label: 'Your question', kind: 'long_text', required: true }],
  actions: [{ id: 'ask', label: 'Ask a question', icon: 'question', hint: '', fields: ['question'] }],
}

test('a submission starts a turn of its own, marked as from the person on the desk', async ({ page }) => {
  const id = await seedIdleAgent(`Desk turn ${randomUUID().slice(0, 6)}`)
  const put = async (path: string, data: object) => {
    const res = await page.request.put(`/api/tasks/${id}/${path}`, { data })
    expect(res.ok(), path).toBe(true)
  }
  await put('desk', { definition: DESK, revision: null })
  await put('desk/enabled', { enabled: true })
  const sent = await page.request.post(`/api/tasks/${id}/desk/submissions`, {
    data: { action: 'ask', values: { question: 'Where do I park on my first day?' } },
  })
  expect(sent.ok(), await sent.text()).toBe(true)

  await expect
    .poll(async () => {
      const { messages } = await apiData<MessagePage>(page.request, `/tasks/${id}/messages?limit=50`)
      const prompt = messages.find((row) => row.kind === 'prompt')
      return prompt?.kind === 'prompt' ? { from: prompt.payload.from, text: prompt.payload.text } : null
    })
    .toMatchObject({
      from: '"local sign-in" on the desk',
      text: expect.stringContaining('Your question (question): Where do I park on my first day?'),
    })

  await page.goto(`/#agents/${id}`)
  await expect(page.getByRole('main').getByText(/local sign-in \u00b7 Ask a question/)).toBeVisible()
  await put('desk/enabled', { enabled: false })
  await page.reload()
  await expect(page.getByRole('main').getByText('Written by "local sign-in" on the desk, not you')).toBeVisible()
})
