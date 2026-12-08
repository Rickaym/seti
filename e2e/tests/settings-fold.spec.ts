import { expect, test } from './support/fixtures.js'

test.use({ foldedCards: true })

test('a long settings page folds its read-mostly cards, remembers one opened, and opens one a link lands in', async ({
  page,
}) => {
  await page.goto('/#settings/ea')
  const card = page.getByRole('region', { name: 'Cost and speed' })
  const show = card.getByRole('button', { name: 'Show Cost and speed' })
  await expect(show).toHaveAttribute('aria-expanded', 'false')
  const bodyId = (await show.getAttribute('aria-controls')) ?? ''
  const body = page.locator(`[id="${bodyId}"]`)
  await expect(body, "the browser's find can still open it").toHaveAttribute('hidden', 'until-found')
  await expect(page.getByRole('region', { name: 'Audio' }).getByRole('button', { name: /^Show / })).toHaveCount(0)

  await show.click()
  await expect(body).toBeVisible()
  await page.reload()
  const hide = page.getByRole('region', { name: 'Cost and speed' }).getByRole('button', { name: 'Hide Cost and speed' })
  await expect(hide, 'this browser remembers the card open').toHaveAttribute('aria-expanded', 'true')
  const reopenedId = (await hide.getAttribute('aria-controls')) ?? ''
  const reopened = page.locator(`[id="${reopenedId}"]`)
  await hide.click()
  await expect(reopened).toBeHidden()

  await page.evaluate((id) => {
    window.dispatchEvent(new CustomEvent('seti:reveal', { detail: id }))
  }, reopenedId)
  await expect(reopened, 'a link that lands in the card opens it').toBeVisible()
})
