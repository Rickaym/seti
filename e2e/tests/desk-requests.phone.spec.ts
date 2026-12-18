import type { PendingRequests } from '@seti/shared'
import { setiAsks, turnDeskOn } from './support/desks.js'
import { apiData, expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { deployingAgent } from './support/requests.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("on a phone a desk's request fits the screen and is answered with a tap", async ({ page, request }) => {
  const agent = await deployingAgent(request, 'Phone desk deployer')
  await turnDeskOn(page, agent.id)
  await page.goto(`/#desks/${agent.id}`)

  const asks = setiAsks(page, 'Permission')
  await expect(asks).toBeVisible()
  await expect(asks.getByTestId('answer-line')).toHaveText('Allow lets this one call run, for this agent only.')
  await expectFitsPhone(page, 'Desk request')
  const deny = asks.getByRole('button', { name: 'Deny' })
  await expectTouchTarget(deny)
  await deny.tap()
  await expect(setiAsks(page)).toHaveCount(0)
  const left = await apiData<PendingRequests>(request, '/requests')
  expect(left.permissions.filter((pending) => pending.task_id === agent.id)).toEqual([])
})
