import { holdAsks, holdReady, micChain } from './support/app-hold.js'
import { expect, test } from './support/fixtures.js'

test.use({ permissions: ['microphone'] })

test('a browser without the Seti app never asks an app to hold the call', async ({ page }) => {
  await holdReady(page, { held: false, device: null, notifies: null })
  const asks = await holdAsks(page)
  await page.goto('/#ea')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Call', exact: true }).click()
  await expect(main.getByRole('region', { name: 'Live call' }).getByTestId('ea-call-status')).toHaveText('Listening')
  await expect.poll(async () => micChain(page)).toContain('App hold: not in this app')
  expect(await micChain(page)).not.toContain('App holds it now: no')
  expect(asks).toEqual([])
})
