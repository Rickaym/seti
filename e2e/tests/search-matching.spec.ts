import { palette, paletteInput, seedTwoAgents } from './support/conversation-search.js'
import { expect, test } from './support/fixtures.js'
import { matchAs, matchLine } from './support/search-matching.js'

test('the palette says it matched by words, why, and opens the Search card to set it up', async ({ page }) => {
  const seeded = await seedTwoAgents()
  await page.goto('/#agents')
  await page.keyboard.press('Control+k')
  await paletteInput(page).fill(`?${seeded.needle}`)
  await expect(matchLine(page)).toHaveText(/^Matched by words\. Matching by meaning needs an embeddings endpoint\./)
  await matchLine(page).getByRole('button', { name: 'Set up' }).click()
  await expect(palette(page)).toBeHidden()
  await expect(page).toHaveURL(/#settings\/ea$/)
  const card = page.getByRole('region', { name: 'Search' })
  await expect(card.getByText('By words').first()).toBeVisible()
  await expect(card.getByText('Not set')).toBeVisible()
  await expect(card.getByText(/conversation text with credentials removed is sent to/)).toBeVisible()
})

test('the palette says when it matched by meaning, and names pgvector when that is missing', async ({ page }) => {
  const seeded = await seedTwoAgents()
  await matchAs(page, 'semantic', null)
  await page.goto('/#agents')
  await page.keyboard.press('Control+k')
  await paletteInput(page).fill(`?${seeded.needle}`)
  await expect(matchLine(page)).toHaveText('Matched by meaning. The query goes to the embeddings provider.')
  await expect(matchLine(page).getByRole('button')).toHaveCount(0)

  await page.unrouteAll({ behavior: 'wait' })
  await matchAs(page, 'words', 'pgvector')
  await paletteInput(page).fill(`?${seeded.other}`)
  await expect(matchLine(page)).toHaveText(/needs pgvector in the database\.Set up$/)
})
