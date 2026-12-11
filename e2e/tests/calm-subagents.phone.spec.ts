import { agentHeader } from './support/calm-header.js'
import { openArchived, seedFanOut } from './support/calm-subagents.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FANOUT } from './support/subtasks.js'

test.use({ layout: 'calm' })

test("on a phone a subagent's header names its parent and goes Back to it", async ({ page }) => {
  const { id, title } = await seedFanOut()
  await page.goto(`/#agents/${id}/sub/${FANOUT.nested.id}`)
  const header = agentHeader(page)
  await expect(header.getByRole('heading', { name: FANOUT.nested.description })).toBeVisible()
  expect((await header.boundingBox())?.height).toBe(56)
  await expect(header).toContainText(`Done`)
  await expect(header).toContainText(`in ${FANOUT.dashboard.description}`)
  await expect(page.getByRole('main').locator('[data-slot="badge"]')).toHaveCount(0)
  await expectFitsPhone(page, 'a subagent on a phone')

  const back = header.getByRole('button', { name: `Back to ${FANOUT.dashboard.description}` })
  await expectTouchTarget(back, 'Back to the parent subagent')
  await back.tap()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}/sub/${FANOUT.dashboard.id}$`))
  await agentHeader(page)
    .getByRole('button', { name: `Back to ${title}` })
    .tap()
  await expect(page).toHaveURL(new RegExp(`#agents/${id}$`))
})

test("on a phone an archived agent's header has Back, Restore and Delete", async ({ page, request }) => {
  const { id, title } = await seedFanOut()
  await openArchived(page, request, id)
  const header = agentHeader(page)
  await expect(header.getByRole('heading', { name: title })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Back to agents' })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Restore' })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Delete agent' })).toBeVisible()
  await expectFitsPhone(page, 'an archived agent on a phone')
})
