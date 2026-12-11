import type { Page } from '@playwright/test'
import { dreamNow, dreamt, idleAgent, openDreams } from './support/dreams.js'
import { expect, test, toasts, unique } from './support/fixtures.js'
import { contextRegion } from './support/frame.js'
import { proposeAsAgent } from './support/knowledge.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { FAKE_CLAUDE_ENV } from './support/processes.js'

test.use({ serverEnv: FAKE_CLAUDE_ENV })

const main = (page: Page) => page.getByRole('main')

test.describe('in the Calm layout', () => {
  test.use({ layout: 'calm' })

  test('a phone opens Context, a pack and Knowledge as full screens that fit', async ({ page, request }) => {
    const title = unique('Phone note')
    await proposeAsAgent(request, title)
    await page.goto('/#context')
    await expect(contextRegion(page, 'Roles')).toBeVisible()
    await expectFitsPhone(page, 'the Context list')

    await contextRegion(page, 'Context packs')
      .getByRole('button', { name: /^Seti guide/ })
      .tap()
    await expect(main(page).getByRole('heading', { name: 'Seti guide', level: 2 })).toBeVisible()
    await expectFitsPhone(page, 'a pack')
    await main(page).getByRole('button', { name: 'Back to context' }).tap()

    await contextRegion(page, 'Knowledge').getByRole('button').tap()
    const card = main(page).getByRole('article', { name: `Note: ${title}` })
    await expect(card).toHaveCSS('border-top-left-radius', '16px')
    await expectFitsPhone(page, 'Knowledge')
    const approve = card.getByRole('button', { name: 'Approve', exact: true })
    await expectTouchTarget(approve, 'Approve')
    await expectTouchTarget(card.getByRole('button', { name: 'Edit, then approve' }), 'Edit, then approve')
    await approve.tap()
    await expect(toasts(page).filter({ hasText: 'Approved' })).toBeVisible()
    await expect(card).toHaveCount(0)
  })

  test('a phone reads the Dreams log two figures to a row', async ({ page, request }) => {
    const id = await idleAgent(request)
    await dreamNow(request)
    await dreamt(request, id)
    await openDreams(page)
    const figures = main(page).getByRole('region', { name: 'Results' }).locator(':scope > div')
    await expect(figures.first()).toHaveCSS('border-top-left-radius', '14px')
    const [first, second, third] = await Promise.all([0, 1, 2].map(async (n) => figures.nth(n).boundingBox()))
    expect(Math.round(first?.y ?? 0)).toBe(Math.round(second?.y ?? 1))
    expect(third?.y ?? 0).toBeGreaterThan(first?.y ?? 0)
    await expectFitsPhone(page, 'the Dreams log')
  })
})

test('with the Calm layout off a phone keeps the classic knowledge card', async ({ page, request }) => {
  await proposeAsAgent(request, unique('Classic phone note'))
  await page.goto('/#context/knowledge:proposed')
  const card = main(page).getByRole('article').first()
  await expect(card).toHaveCSS('border-top-left-radius', '0px')
  await expect(card.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
})
