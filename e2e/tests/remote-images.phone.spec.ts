import { expect } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'
import { browserRequests, IMAGE_HOST, pictureFetches, seedRemoteImage, toHost } from './support/remote-images.js'
import { sinkTest as test } from './support/sink-upstream.js'

test('on a phone a remote image waits as a chip until it is tapped', async ({ page, sink }) => {
  const asked = browserRequests(page)
  const { id, path } = await seedRemoteImage('Phone remote image')
  await page.goto(`/#agents/${id}`)
  const reply = page.getByRole('region', { name: 'Transcript' }).locator('[data-find-text]', { hasText: 'Here is' })
  const chip = reply.getByRole('button', { name: `Load image from ${IMAGE_HOST}` })
  await expect(chip).toBeVisible()
  await expect(reply.locator('img')).toHaveCount(0)
  await expectFitsPhone(page, 'a reply with a remote image chip')
  expect(pictureFetches(sink, path)).toEqual([])

  await chip.tap()
  const image = reply.locator(`img[data-remote-image="${IMAGE_HOST}"]`)
  await expect(image).toBeVisible()
  await expect(image).toHaveAttribute('src', /^data:image\/png;base64,/)
  expect(pictureFetches(sink, path)).toHaveLength(1)
  expect(toHost(asked)).toEqual([])
})
