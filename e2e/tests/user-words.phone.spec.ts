import { expect, test } from './support/fixtures.js'
import { fromMore } from './support/frame.js'
import { expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'
import { expectReceipt, seedCitedWords } from './support/user-words.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

test("a phone opens the user's words an agent passed on in a bottom sheet", async ({ page, request }) => {
  const seed = await seedCitedWords(request)
  const sheet = page.getByTestId('user-words-sheet')
  const close = sheet.getByRole('button', { name: 'Close your words' })

  await page.goto(`/#agents/${seed.recipient.id}`)
  await page.locator('[data-input="team-direct"]').filter({ hasText: seed.text }).getByTestId('user-words-chip').tap()
  await expectReceipt(sheet, seed)
  await expectTouchTarget(close)
  await close.tap()
  await expect(sheet).toHaveCount(0)

  await page.goto(`/#agents/${seed.citer.id}`)
  await page.getByTestId('user-words-chip').tap()
  await expectReceipt(sheet, seed)
  await close.tap()

  await page.goto('/#agents')
  await (await fromMore(page, 'Group chat')).tap()
  const chat = page.getByRole('dialog', { name: 'Group chat' })
  await chat.getByTestId('team-message').filter({ hasText: seed.text }).getByTestId('user-words-chip').tap()
  await expectReceipt(sheet, seed)
  await close.tap()
  await expect(sheet).toHaveCount(0)
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll).toBe(0)
})
