import { startCalm } from './support/calm-layout.js'
import {
  clipboard,
  codeBlock,
  PLACES,
  pressCopyCode,
  seedCodeCopy,
  seedTeamCode,
  type Place,
} from './support/code-copy.js'
import { expect, test, unique } from './support/fixtures.js'

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
})

for (const calm of [false, true]) {
  test.describe(calm ? 'in the Calm layout' : 'in the classic layout', () => {
    for (const place of Object.keys(PLACES) as Place[]) {
      test(`Copy code on a block ${place} in a reply copies only the code`, async ({ page }) => {
        if (calm) {
          await startCalm(page)
        }
        const id = await seedCodeCopy(unique('Code copy'))
        await page.goto(`/#agents/${id}`)
        const { code } = PLACES[place]
        const block = codeBlock(page, code)
        await expect(block).toBeVisible()
        await pressCopyCode(page, block, false)
        await expect.poll(async () => clipboard(page)).toBe(code)
      })
    }

    test('Copy reply still copies the whole reply that opens with a code block', async ({ page }) => {
      if (calm) {
        await startCalm(page)
      }
      const id = await seedCodeCopy(unique('Reply copy'))
      await page.goto(`/#agents/${id}`)
      const reply = page.locator('.group\\/reply', { hasText: PLACES.first.code })
      await reply.getByText('That runs the first suite.').hover()
      const copy = reply.getByRole('button', { name: 'Copy reply' })
      await expect(copy).toBeVisible()
      await copy.click()
      await expect.poll(async () => clipboard(page)).toBe(PLACES.first.text)
    })
  })
}

test('Copy code on a group chat message that opens with a code block copies only the code', async ({ page }) => {
  await seedTeamCode(unique('Team code copy'), `cc${Date.now().toString(36)}`)
  await page.goto('/#agents')
  await page.keyboard.press('Control+Shift+L')
  const message = page
    .getByRole('complementary', { name: 'Group chat' })
    .getByTestId('team-message')
    .filter({ hasText: PLACES.first.code })
  await pressCopyCode(page, message.locator('[data-code-block]'), false)
  await expect.poll(async () => clipboard(page)).toBe(PLACES.first.code)
  await message.getByText('That runs the first suite.').hover()
  await message.getByRole('button', { name: 'Copy reply' }).click()
  await expect.poll(async () => clipboard(page)).toBe(PLACES.first.text)
})
