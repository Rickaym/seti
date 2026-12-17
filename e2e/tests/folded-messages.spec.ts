import { pickMore } from './support/calm-header.js'
import { expect, test, unique } from './support/fixtures.js'
import { entryWith, expectFolded, seedFoldedChat, shownLines, TAILS, transcriptOf } from './support/folded-messages.js'

test('long messages from other parties fold to three lines and open in place', async ({ page }) => {
  const id = await seedFoldedChat(unique('Folds'))
  await page.goto(`/#agents/${id}`)
  const team = entryWith(page, 'Here is where the import stands')
  await expect(team).toContainText('Group chat, from courier')
  await expectFolded(team)
  await expectFolded(entryWith(page, 'Access allowed'))
  await expect(
    entryWith(page, 'Thanks, all good.').getByRole('button'),
    'a message that fits has no control',
  ).toHaveCount(0)

  const blocks = entryWith(page, 'step_1()')
  await expect(blocks.locator('pre').first(), 'the code block has loaded').toBeAttached()
  await expectFolded(blocks)

  const own = transcriptOf(page).locator('[data-own-message]')
  const brief = own.filter({ hasText: 'Written by the EA' })
  await expect(brief.getByRole('button', { name: 'Show more' }), 'a message the EA wrote folds').toBeVisible()
  await expect(
    own.filter({ hasText: TAILS.own }).getByRole('button'),
    "the owner's own message never folds",
  ).toHaveCount(0)

  await expect(team.getByRole('listitem').first(), 'the Markdown has loaded').toBeVisible()
  await team.getByRole('button', { name: 'Show more' }).scrollIntoViewIfNeeded()
  const top = (await team.boundingBox())?.y
  await team.getByRole('button', { name: 'Show more' }).click()
  await expect(team.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
  expect((await team.boundingBox())?.y, 'opening keeps the top in place').toBe(top)
  expect((await shownLines(team)).cut).toBe(false)
  await expect(team.getByText(TAILS.team)).toBeVisible()

  await team.getByRole('button', { name: 'Show less' }).focus()
  await page.keyboard.press('Enter')
  await expectFolded(team)
  await team.getByRole('button', { name: 'Show more' }).focus()
  await page.keyboard.press('Space')
  await expect(team.getByRole('button', { name: 'Show less' })).toBeVisible()
})

test('a folded message keeps its whole text for copy, and find opens the one holding the match', async ({ page }) => {
  const id = await seedFoldedChat(unique('Fold find'))
  await page.goto(`/#agents/${id}`)
  const seti = entryWith(page, 'Access allowed')
  await expectFolded(seti)
  const copied = await seti.locator('[data-folded]').evaluate((el) => {
    const selection = window.getSelection()
    selection?.selectAllChildren(el)
    return selection?.toString() ?? ''
  })
  expect(copied, 'selecting the folded message copies all of it').toContain(TAILS.seti)

  await pickMore(page, 'Find in this chat')
  await page.getByTestId('chat-find-input').fill('cormorant')
  await expect(page.getByTestId('chat-find-count')).toHaveText(/1 of 1/)
  await expect(seti.getByRole('button', { name: 'Show less' }), 'find opens the folded message').toBeVisible()
  await expect(seti.getByText(TAILS.seti, { exact: false })).toBeVisible()
})
