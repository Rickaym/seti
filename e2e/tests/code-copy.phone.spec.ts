import { startCalm } from './support/calm-layout.js'
import { clipboard, codeBlock, PLACES, pressCopyCode, seedCodeCopy, type Place } from './support/code-copy.js'
import { expect, test, unique } from './support/fixtures.js'

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
})

for (const calm of [false, true]) {
  test(`a tap on Copy code copies only the code wherever the block sits${calm ? ', Calm layout' : ''}`, async ({
    page,
  }) => {
    if (calm) {
      await startCalm(page)
    }
    const id = await seedCodeCopy(unique('Phone code copy'))
    await page.goto(`/#agents/${id}`)
    for (const place of Object.keys(PLACES) as Place[]) {
      const { code } = PLACES[place]
      const block = codeBlock(page, code)
      await block.scrollIntoViewIfNeeded()
      await pressCopyCode(page, block, true)
      await expect.poll(async () => clipboard(page)).toBe(code)
    }
  })
}
