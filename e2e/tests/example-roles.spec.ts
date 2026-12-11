import type { ContextPack } from '@seti/shared'
import { apiData, expect, test } from './support/fixtures.js'
import { removeAllRoles, rolesSection } from './support/roles.js'

test("an install with no roles offers the example roles, and one tap adds one as the user's own", async ({
  page,
  request,
}) => {
  await removeAllRoles(request)
  try {
    await page.goto('/#context')
    const roles = rolesSection(page)
    const empty = roles.getByTestId('no-roles')
    await expect(empty).toContainText('A role is a standing brief an agent works under')
    await expect(empty).not.toHaveClass(/destructive|warning/)

    await empty.getByRole('button', { name: 'PR reviewer' }).click()
    await expect(page).toHaveURL(/#context\/pack:[0-9a-f-]{36}$/)
    const main = page.getByRole('main')
    await expect(main.getByLabel('Role content')).toHaveValue(/^PR reviewer: you review pull requests/)
    await expect(main.getByRole('button', { name: 'Delete role' })).toBeVisible()
    await expect(empty).toBeHidden()
    await expect(roles.getByRole('button', { name: /^PR reviewer/ })).toBeVisible()

    await roles.getByRole('button', { name: 'Example roles' }).click()
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem')).toHaveText(['Researcher'])
    await menu.getByRole('menuitem', { name: 'Researcher' }).click()
    await expect(main.getByLabel('Role content')).toHaveValue(/^Researcher: you investigate a question/)
    await expect(roles.getByRole('button', { name: 'Example roles' })).toBeHidden()

    const added = (await apiData<ContextPack[]>(request, '/context/packs')).filter((pack) => pack.kind === 'role')
    expect(added.map((pack) => [pack.name, pack.builtin])).toEqual([
      ['PR reviewer', false],
      ['Researcher', false],
    ])
  } finally {
    await removeAllRoles(request)
  }
})
