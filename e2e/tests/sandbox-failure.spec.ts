import { expect, test, unique } from './support/fixtures.js'
import { expectFolderRemedy, LEAVE_SANDBOX, SANDBOX_DENIAL, seedSandboxDenial } from './support/sandbox-failure.js'
import { agentRow } from './support/workspaces.js'

test('a path the sandbox kept out offers its folder in the Calm notice, never the sandbox off', async ({ page }) => {
  const id = await seedSandboxDenial(unique('Calm kept out'))
  await page.goto(`/#agents/${id}`)
  await expectFolderRemedy(page, async (add) => {
    await add.click()
  })
})

test.describe('in the classic layout', () => {
  test.use({ layout: 'classic' })

  test('the notice and the agent row read the same cause and offer the folder', async ({ page }) => {
    const id = await seedSandboxDenial(unique('Kept out'))
    await page.goto(`/#agents/${id}`)
    await expectFolderRemedy(page, async (add) => {
      await add.click()
    })
    const row = agentRow(page, id)
    await expect(row).toContainText(SANDBOX_DENIAL.title)
    await expect(row).not.toContainText(LEAVE_SANDBOX)
  })
})
