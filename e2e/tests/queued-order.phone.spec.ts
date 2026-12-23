import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectBelowTurn, finishTurn, QUEUED, reply, steppedAgent } from './support/queued-order.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a message queued mid-turn on a phone shows below what the agent said first', async ({ page, request }) => {
  const { id, gate } = await steppedAgent(page, 'Phone queued order')
  await reply(page).fill(QUEUED)
  await page.getByRole('button', { name: 'Queue message' }).tap()
  await finishTurn(page, gate)
  await expectBelowTurn(page)
  expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
})
