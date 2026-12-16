import { expect, test } from './support/fixtures.js'
import { appHeader } from './support/frame.js'
import { DIRECT_ENV } from './support/mcp-direct.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { cardStyle, loadsNothing, openReturnPage } from './support/return-page.js'

test.use({ serverEnv: DIRECT_ENV })

test('on a phone the sign-in return page fits, its card is rounded and Back to Seti is a full-width tap', async ({
  page,
}) => {
  await openReturnPage(page)
  expect(await cardStyle(page)).toEqual({ radius: 16, border: 1 })
  expect(await loadsNothing(page)).toBe(true)
  await expectFitsPhone(page, 'the sign-in return page')
  const back = page.getByRole('link', { name: 'Back to Seti' })
  await expectTouchTarget(back, 'Back to Seti')
  const card = await page.getByRole('main').boundingBox()
  const link = await back.boundingBox()
  expect(Math.abs((link?.width ?? 0) - ((card?.width ?? 0) - 2 * 20 - 2))).toBeLessThanOrEqual(1)

  await back.tap()
  await expect(appHeader(page)).toBeVisible()
  expect(new URL(page.url()).pathname).toBe('/')
})
