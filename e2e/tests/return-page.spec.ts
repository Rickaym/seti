import { expect, test } from './support/fixtures.js'
import { appHeader } from './support/frame.js'
import { DIRECT_ENV } from './support/mcp-direct.js'
import { cardStyle, loadsNothing, openReturnPage } from './support/return-page.js'

test.use({ serverEnv: DIRECT_ENV })

test('the page a sign-in returns to is a rounded card under the wordmark, with a working Back to Seti', async ({
  page,
}) => {
  await openReturnPage(page)
  await expect(page.getByText('SETI', { exact: true })).toBeVisible()
  expect(await cardStyle(page)).toEqual({ radius: 16, border: 1 })
  const back = page.getByRole('link', { name: 'Back to Seti' })
  const corner = await back.evaluate((link) => parseFloat(getComputedStyle(link).borderTopLeftRadius))
  expect(corner).toBe(12)
  expect(await loadsNothing(page)).toBe(true)
  await page.emulateMedia({ colorScheme: 'dark' })
  const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await page.emulateMedia({ colorScheme: 'light' })
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(dark)

  await back.click()
  await expect(appHeader(page)).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/')
})
