import { startCalm } from './support/calm-layout.js'
import { test, unique } from './support/fixtures.js'
import { expectFitsPhone, expectTouchTarget } from './support/phone-layout.js'
import { expectFolderRemedy, seedSandboxDenial } from './support/sandbox-failure.js'

test('a phone offers the folder the sandbox kept out with a touch-sized button', async ({ page }) => {
  await startCalm(page)
  const id = await seedSandboxDenial(unique('Kept out on a phone'))
  await page.goto(`/#agents/${id}`)
  await expectFolderRemedy(page, async (add) => {
    await expectTouchTarget(add)
    await add.tap()
  })
  await expectFitsPhone(page, 'the folder the sandbox kept out')
})
