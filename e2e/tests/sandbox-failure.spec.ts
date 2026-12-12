import { test, unique } from './support/fixtures.js'
import { expectFolderRemedy, seedSandboxDenial } from './support/sandbox-failure.js'

test('a path the sandbox kept out offers its folder in the Calm notice, never the sandbox off', async ({ page }) => {
  const id = await seedSandboxDenial(unique('Calm kept out'))
  await page.goto(`/#agents/${id}`)
  await expectFolderRemedy(page, async (add) => {
    await add.click()
  })
})
