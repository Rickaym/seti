import { holdAsks, holdReady, micChain } from './support/app-hold.js'
import { launch, phoneHooks } from './support/background.js'
import { expect, test } from './support/fixtures.js'

test.use({ permissions: ['microphone'] })

const HELD = { held: true, device: 'Pixel', notifies: true }

test('in the Seti app the Call tap asks the app to hold the call, with no background warning', async ({ page }) => {
  await holdReady(page, HELD)
  const asks = await holdAsks(page)
  await page.goto('/?app=call&app-notify=on#ea')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Call', exact: true }).tap()
  const card = main.getByRole('region', { name: 'Live call' })
  await expect(card.getByTestId('ea-call-status')).toHaveText('Listening')
  await expect.poll(() => asks.length).toBe(1)
  await expect(card.getByText(/in the background/)).toHaveCount(0)
  await expect.poll(async () => micChain(page)).toContain('Mic service: asked at call start')
  expect(await micChain(page)).toContain('App holds it now: Pixel')
  expect(await micChain(page)).toContain('Call notice: shown by the app')
})

test('with the app notifications off the app still holds the call, and the card says so', async ({ page }) => {
  await holdReady(page, { ...HELD, notifies: false })
  const asks = await holdAsks(page)
  await page.goto('/?app=call&app-notify=off#ea')
  const main = page.getByRole('main')
  await main.getByRole('button', { name: 'Call', exact: true }).tap()
  const card = main.getByRole('region', { name: 'Live call' })
  await expect(card.getByText(/cannot show its notification/)).toBeVisible()
  await expect.poll(() => asks.length).toBe(1)
  await expect.poll(async () => micChain(page)).toContain('Call notice: not shown (notifications blocked)')
})

test('a page the app reopens with its mark holds the call although it loaded without one', async ({ page }) => {
  await phoneHooks(page)
  await holdReady(page, HELD)
  const asks = await holdAsks(page)
  await page.goto('/#ea')
  await launch(page, `${new URL(page.url()).origin}/?app=call&app-notify=on`)
  await expect(page).toHaveURL(/#ea$/)
  await page.getByRole('main').getByRole('button', { name: 'Call', exact: true }).tap()
  await expect.poll(() => asks.length).toBe(1)
})
