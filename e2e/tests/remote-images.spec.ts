import { expect } from './support/fixtures.js'
import { browserRequests, IMAGE_HOST, pictureFetches, seedRemoteImage, toHost } from './support/remote-images.js'
import { sinkTest as test } from './support/sink-upstream.js'

test('a remote image in an agent reply loads only when the user clicks its chip', async ({ page, sink }) => {
  const asked = browserRequests(page)
  const { id, path } = await seedRemoteImage('Remote image')
  await page.goto(`/#agents/${id}`)
  const reply = page.getByRole('region', { name: 'Transcript' }).locator('[data-find-text]', { hasText: 'Here is' })
  const chip = reply.getByRole('button', { name: `Load image from ${IMAGE_HOST}` })
  await expect(chip).toBeVisible()
  await expect(chip).toHaveText(IMAGE_HOST)
  await expect(reply.locator('img')).toHaveCount(0)

  await chip.hover()
  await expect(page.getByRole('tooltip')).toContainText('Latency chart')
  await expect(page.getByRole('tooltip')).toContainText(`Image from ${IMAGE_HOST}, not loaded`)
  expect(pictureFetches(sink, path)).toEqual([])

  await chip.focus()
  await page.keyboard.press('Enter')
  const image = reply.locator(`img[data-remote-image="${IMAGE_HOST}"]`)
  await expect(image).toBeVisible()
  await expect(image).toHaveAttribute('src', /^data:image\/png;base64,/)
  await expect(image).toHaveAttribute('alt', 'Latency chart')
  expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1)
  await expect(chip).toHaveCount(0)

  const fetched = pictureFetches(sink, path)
  expect(fetched.map((seen) => seen.path)).toEqual([path])
  const sentHeaders = Object.keys(fetched[0]?.headers ?? {})
  expect(sentHeaders.filter((name) => ['cookie', 'referer', 'authorization', 'origin'].includes(name))).toEqual([])
  expect(toHost(asked)).toEqual([])
})
