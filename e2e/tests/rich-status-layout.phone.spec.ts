import { expect, test } from './support/fixtures.js'
import { rowShape } from './support/list-row.js'
import { mockOwnClient } from './support/mcp-direct.js'
import { serverRow } from './support/mcp-sign-in.js'
import { resetRichStatus, richStatusOn } from './support/mods.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('on a phone a source row puts its actions under it, as an MCP server row does', async ({ page, request }) => {
  await richStatusOn(request, false)
  await mockOwnClient(page)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText('Redirect URI')).toBeVisible()
  const mcp = await rowShape(gmail)
  const mcpToggle = await gmail.getByRole('button').first().boundingBox()
  const mcpSwitch = await gmail.getByRole('switch').first().boundingBox()
  expect(mcpSwitch?.y ?? 0).toBeGreaterThanOrEqual((mcpToggle?.y ?? 0) + (mcpToggle?.height ?? 0) - 1)

  await page.goto('/#settings/rich-status.settings')
  const main = page.getByRole('main')
  const spotifySwitch = main.getByRole('switch', { name: 'Spotify' })
  await spotifySwitch.click()
  await main.getByLabel('Client ID').fill('e2e-spotify-client-0004')
  await main.getByRole('button', { name: 'Save' }).click()
  const spotify = main.getByRole('listitem').filter({ hasText: 'Spotify' })
  await expect(spotify.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  const shape = await rowShape(spotify)
  const toggle = await spotify.getByRole('button').first().boundingBox()
  const own = await spotifySwitch.boundingBox()
  expect(own?.y ?? 0).toBeGreaterThanOrEqual((toggle?.y ?? 0) + (toggle?.height ?? 0) - 1)
  expect(shape.badge).toBe(mcp.badge)
  expect(shape.notes.map((note) => note.replace(/https?:\S+/, 'URI'))).toEqual(
    mcp.notes.map((note) => note.replace(/https?:\S+/, 'URI')),
  )
  await expectFitsPhone(page, 'Rich status sources laid out as MCP servers')
})
