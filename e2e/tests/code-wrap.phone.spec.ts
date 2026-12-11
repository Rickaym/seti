import { startCalm } from './support/calm-layout.js'
import {
  blockWith,
  INLINE_TOKEN,
  ONE_LINE,
  overflowOf,
  seedCodeWrap,
  textUnderCopy,
  TWO_LINES,
} from './support/code-wrap.js'
import { expect, test, unique } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
})

for (const calm of [false, true]) {
  test(`on a phone a one-line code block wraps clear of its copy button${calm ? ', Calm layout' : ''}`, async ({
    page,
  }) => {
    if (calm) {
      await startCalm(page)
    }
    const id = await seedCodeWrap(unique('Phone code wrap'))
    await page.goto(`/#agents/${id}`)
    const pane = page.getByRole('region', { name: 'Transcript' })
    await expect(pane.getByText(INLINE_TOKEN)).toBeVisible()

    const one = blockWith(page, ONE_LINE)
    expect(await overflowOf(one.locator('pre'))).toBe(0)
    expect(await textUnderCopy(one)).toBeLessThanOrEqual(0)
    expect(await overflowOf(blockWith(page, TWO_LINES).locator('pre'))).toBeGreaterThan(0)
    expect(await overflowOf(pane)).toBe(0)
    await expectFitsPhone(page, 'the wrapped code')

    await one.getByRole('button', { name: 'Copy code' }).tap()
    await expect.poll(async () => page.evaluate(async () => navigator.clipboard.readText())).toBe(ONE_LINE)
  })
}
