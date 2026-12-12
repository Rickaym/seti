import { expect, test } from './support/fixtures.js'
import { agentList } from './support/frame.js'
import { holdDown, openHint } from './support/hint.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { forgotten, messageSent, seedQuietAgent } from './support/quiet-prs.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test('on a phone the agent list marks a forgotten PR, and holding the mark names it', async ({ page }) => {
  const { id, number } = await seedQuietAgent('Phone quiet mark')
  await page.goto('/#agents')
  const words = `PR #${String(number)} quiet for 4 days`
  const mark = agentList(page).locator(`[data-task-id="${id}"]`).getByRole('img', { name: words })
  await expect(mark).toBeVisible()
  await mark.scrollIntoViewIfNeeded()
  await holdDown(page, mark)
  await expect(openHint(page)).toHaveText(words)
})

test("on a phone Home's Forgotten group asks the agent and dismisses another", async ({ page }) => {
  const asked = await seedQuietAgent('Phone quiet ask')
  const dismissed = await seedQuietAgent('Phone quiet dismiss')
  await page.goto('/#home')
  const entry = forgotten(page).locator(`[data-task-id="${asked.id}"]`)
  await entry.scrollIntoViewIfNeeded()
  await expect(entry).toContainText(`PR #${String(asked.number)} quiet for 4 days`)
  const ask = entry.getByRole('button', { name: `Ask ${asked.title} to pick it up` })
  await expectTouchTarget(ask)
  await expectFitsPhone(page, 'Home with the Forgotten group')

  const sent = messageSent(page, asked.id)
  await ask.tap()
  expect(((await sent).postDataJSON() as { prompt: string }).prompt).toContain(asked.url)
  await expect(entry).toHaveCount(0)

  const other = forgotten(page).locator(`[data-task-id="${dismissed.id}"]`)
  const dismiss = other.getByRole('button', { name: `Dismiss ${dismissed.title} for a week` })
  await expectTouchTarget(dismiss)
  await dismiss.tap()
  await expect(other).toHaveCount(0)
})
