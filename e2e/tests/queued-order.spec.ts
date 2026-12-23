import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectBelowTurn, finishTurn, QUEUED, reply, steppedAgent } from './support/queued-order.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('a message queued mid-turn shows below what the agent said before it took it', async ({ page, request }) => {
  const { id, gate } = await steppedAgent(page, 'Queued order')
  await reply(page).fill(QUEUED)
  await reply(page).press('Enter')
  await finishTurn(page, gate)
  await expectBelowTurn(page)
  expect((await request.delete(`/api/tasks/${id}`)).ok()).toBe(true)
})
