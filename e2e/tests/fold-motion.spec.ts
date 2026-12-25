import { expect, test, unique } from './support/fixtures.js'
import { glides, probeGlides, turnSeconds } from './support/fold-motion.js'
import { entryWith, expectFolded, expectOpened, seedFoldedChat } from './support/folded-messages.js'

test('Show more glides a folded message open and closed with a turning chevron', async ({ page }) => {
  await probeGlides(page)
  const id = await seedFoldedChat(unique('Fold glide'))
  await page.goto(`/#agents/${id}`)
  const team = entryWith(page, 'Here is where the import stands')
  await expectFolded(team)
  const more = team.getByRole('button', { name: 'Show more' })
  expect(await turnSeconds(more.locator('svg')), 'the chevron turns in the fold time').toBeCloseTo(0.2)

  const before = await glides(page)
  await more.click()
  await expectOpened(team)
  expect(await glides(page), 'opening glides instead of jumping').toBeGreaterThan(before)

  const opened = await glides(page)
  await team.getByRole('button', { name: 'Show less' }).click()
  await expectFolded(team)
  expect(await glides(page), 'closing glides too').toBeGreaterThan(opened)
})

test('with reduced motion a fold opens and closes at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await probeGlides(page)
  const id = await seedFoldedChat(unique('Fold still'))
  await page.goto(`/#agents/${id}`)
  const team = entryWith(page, 'Here is where the import stands')
  await expectFolded(team)
  const more = team.getByRole('button', { name: 'Show more' })
  expect(await turnSeconds(more.locator('svg')), 'the chevron turns at once').toBe(0)

  await more.click()
  await expectOpened(team)
  await team.getByRole('button', { name: 'Show less' }).click()
  await expectFolded(team)
  expect(await glides(page), 'nothing glides').toBe(0)
})
