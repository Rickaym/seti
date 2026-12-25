import { expect, test, unique } from './support/fixtures.js'
import { glides, probeGlides } from './support/fold-motion.js'
import { entryWith, expectFolded, expectOpened, seedFoldedChat } from './support/folded-messages.js'

test('a tap on Show more glides a folded message open, and Show less folds it back into view', async ({ page }) => {
  await probeGlides(page)
  const id = await seedFoldedChat(unique('Phone glide'))
  await page.goto(`/#agents/${id}`)
  const team = entryWith(page, 'Here is where the import stands')
  await expectFolded(team)

  await team.getByRole('button', { name: 'Show more' }).tap()
  await expectOpened(team)
  expect(await glides(page), 'opening glides').toBeGreaterThan(0)
  await team.getByRole('button', { name: 'Show less' }).tap()
  await expectFolded(team)
  await expect(team.getByRole('button', { name: 'Show more' }), 'the folded message is back in view').toBeInViewport()
})

test('with reduced motion a phone opens and closes a fold at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await probeGlides(page)
  const id = await seedFoldedChat(unique('Phone still'))
  await page.goto(`/#agents/${id}`)
  const team = entryWith(page, 'Here is where the import stands')
  await expectFolded(team)

  await team.getByRole('button', { name: 'Show more' }).tap()
  await expectOpened(team)
  await team.getByRole('button', { name: 'Show less' }).tap()
  await expectFolded(team)
  expect(await glides(page), 'nothing glides').toBe(0)
})
