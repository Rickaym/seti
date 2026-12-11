import { expect, test } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { removeAllRoles, rolesSection } from './support/roles.js'

test('on a phone the empty Roles list explains roles and adds an example with a tap', async ({ page, request }) => {
  await removeAllRoles(request)
  try {
    await page.goto('/#context')
    const empty = rolesSection(page).getByTestId('no-roles')
    await expect(empty).toContainText('A role is a standing brief an agent works under')
    await empty.scrollIntoViewIfNeeded()
    await expectFitsPhone(page, 'Context page with the example roles')
    const researcher = empty.getByRole('button', { name: 'Researcher' })
    await expectTouchTarget(researcher)
    await researcher.tap()
    await expect(page.getByRole('main').getByLabel('Role content')).toHaveValue(/^Researcher: you investigate/)
    await expectFitsPhone(page, 'example role editor')
  } finally {
    await removeAllRoles(request)
  }
})
