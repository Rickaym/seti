import { palette, paletteInput, seedTwoAgents } from './support/conversation-search.js'
import { expect, test } from './support/fixtures.js'
import { fromMore } from './support/frame.js'
import { expectTouchTarget } from './support/phone-layout.js'
import { fakeEmbeddings, matchAs, matchLine, saveEndpoint } from './support/search-matching.js'

test('on a phone the palette says how it matched and Set up opens the Search card', async ({ page }) => {
  const seeded = await seedTwoAgents()
  await page.goto('/#agents')
  await (await fromMore(page, 'Search')).tap()
  await paletteInput(page).fill(`?${seeded.needle}`)
  await expect(matchLine(page)).toHaveText(/^Matched by words\. Matching by meaning needs an embeddings endpoint\./)
  const setup = matchLine(page).getByRole('button', { name: 'Set up' })
  await expectTouchTarget(setup, 'Set up')
  await setup.tap()
  await expect(palette(page)).toBeHidden()
  const card = page.getByRole('region', { name: 'Search' })
  await expect(card.getByTestId('embedder-in-use')).toHaveText('None')
  const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(scroll).toBe(0)
})

test('on a phone the palette says when it matched by meaning', async ({ page }) => {
  const seeded = await seedTwoAgents()
  await matchAs(page, 'semantic', null)
  await page.goto('/#agents')
  await (await fromMore(page, 'Search')).tap()
  await paletteInput(page).fill(`?${seeded.needle}`)
  await expect(matchLine(page)).toHaveText('Matched by meaning. The query goes to the embeddings provider.')
})

test('on a phone the Search card saves and removes a local embeddings endpoint', async ({ page }) => {
  const endpoint = await fakeEmbeddings()
  try {
    await page.goto('/#settings/ea')
    const card = page.getByRole('region', { name: 'Search' })
    await card.getByRole('button', { name: 'Show' }).tap()
    await saveEndpoint(card, endpoint.url)
    await expect(card.getByTestId('embedder-in-use')).toContainText('local-embed at 127.0.0.1')
    const remove = card.getByRole('button', { name: 'Remove' })
    await expectTouchTarget(remove, 'Remove')
    await remove.tap()
    await expect(card.getByTestId('embedder-in-use')).toHaveText('None')
  } finally {
    await endpoint.close()
  }
})
