import { expect, test } from './support/fixtures.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectReceipt, seedCitedWords } from './support/user-words.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("the user sees where an agent passed on the user's words, in both transcripts and the group chat", async ({
  page,
  request,
}) => {
  const seed = await seedCitedWords(request)
  const popover = page.getByTestId('user-words-popover')

  await page.goto(`/#agents/${seed.recipient.id}`)
  const update = page.locator('[data-input="team-direct"]').filter({ hasText: seed.text })
  await update.getByTestId('user-words-chip').click()
  await expectReceipt(popover, seed)
  await expect(popover).toContainText('only you and this agent see it')
  await page.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)

  await page.keyboard.press('Control+Shift+L')
  const panel = page.getByRole('complementary', { name: 'Group chat' })
  const chip = panel.getByTestId('team-message').filter({ hasText: seed.text }).getByTestId('user-words-chip')
  await chip.focus()
  await page.keyboard.press('Enter')
  await expectReceipt(popover, seed)
  await expect(popover).toContainText(`only you and @${seed.recipient.handle} see it`)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+Shift+L')

  await page.goto(`/#agents/${seed.citer.id}`)
  const call = page.locator('details').filter({ has: page.getByTestId('user-words-chip') })
  await call.getByTestId('user-words-chip').click()
  await expectReceipt(popover, seed)
  await expect(call).not.toHaveAttribute('open')
  await page.keyboard.press('Escape')
})
