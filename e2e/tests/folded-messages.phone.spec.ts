import { expect, test, unique } from './support/fixtures.js'
import { entryWith, expectFolded, seedFoldedChat, shownLines, TAILS } from './support/folded-messages.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'

test('a phone folds a long group chat message to three lines and a tap opens it in place', async ({ page }) => {
  const id = await seedFoldedChat(unique('Phone folds'))
  await page.goto(`/#agents/${id}`)
  const team = entryWith(page, 'Here is where the import stands')
  await expectFolded(team)
  const more = team.getByRole('button', { name: 'Show more' })
  await expectTouchTarget(more, 'Show more')
  await expectFitsPhone(page, 'chat with folded messages')

  await expect(team.getByRole('listitem').first(), 'the Markdown has loaded').toBeVisible()
  await more.scrollIntoViewIfNeeded()
  const top = (await team.boundingBox())?.y
  await more.tap()
  await expect(team.getByRole('button', { name: 'Show less' })).toBeVisible()
  expect((await team.boundingBox())?.y, 'opening keeps the top in place').toBe(top)
  expect((await shownLines(team)).cut).toBe(false)
  await expect(team.getByText(TAILS.team)).toBeVisible()
  await team.getByRole('button', { name: 'Show less' }).tap()
  await expectFolded(team)
})
