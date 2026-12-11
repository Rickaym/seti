import { STARTER_WORDS } from '@seti/shared'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { chatServers, removeChatServers, rulesFor, STARTER_TIMEOUT_MS, starterSet } from './support/starter-rules.js'

test('on a phone a starter set reads in full, fits, and applies or declines with a tap', async ({ page, request }) => {
  test.setTimeout(STARTER_TIMEOUT_MS)
  const [taken, declined] = await chatServers(request, 2)
  if (taken === undefined || declined === undefined) {
    throw new Error('no servers')
  }
  try {
    await page.goto('/#settings/permissions')
    const set = starterSet(page, taken)
    await expect(set).toContainText(STARTER_WORDS.review.does)
    await set.scrollIntoViewIfNeeded()
    await expectFitsPhone(page, 'Permissions with starter rules')
    const apply = set.getByRole('button', { name: 'Apply' })
    await expectTouchTarget(apply)
    await expectTouchTarget(set.getByRole('button', { name: 'Decline' }))
    await apply.tap()
    await expect(set).toBeHidden()
    expect(await rulesFor(request, taken)).toHaveLength(3)
    const other = starterSet(page, declined)
    await other.getByRole('button', { name: 'Decline' }).tap()
    await expect(other).toBeHidden()
    expect(await rulesFor(request, declined)).toEqual([])
    await expect(page.getByTestId('cli-sender-hint')).toBeVisible()
    await expectFitsPhone(page, 'Permissions after the starter sets')
  } finally {
    await removeChatServers(request, [taken, declined])
  }
})
