import { expect, test } from './support/fixtures.js'
import { rowShape, signInPlace } from './support/list-row.js'
import { mockOwnClient } from './support/mcp-direct.js'
import { serverRow } from './support/mcp-sign-in.js'
import { resetRichStatus, richStatusOn } from './support/mods.js'

test.afterEach(async ({ request }) => {
  await resetRichStatus(request)
})

test('a source waiting for its sign-in is laid out as an MCP server waiting for its own', async ({ page, request }) => {
  await richStatusOn(request, false)
  await mockOwnClient(page)
  await page.goto('/#settings/mcp')
  const gmail = serverRow(page, 'gmail')
  await expect(gmail.getByText('Redirect URI')).toBeVisible()
  const mcp = await rowShape(gmail)
  const mcpSignIn = await signInPlace(gmail, gmail.getByRole('button', { name: 'Sign in', exact: true }))

  await page.goto('/#settings/rich-status.settings')
  const main = page.getByRole('main')
  await main.getByRole('switch', { name: 'Spotify' }).click()
  await main.getByLabel('Client ID').fill('e2e-spotify-client-0003')
  await main.getByRole('button', { name: 'Save' }).click()
  const spotify = main.getByRole('listitem').filter({ hasText: 'Spotify' })
  const signIn = spotify.getByRole('button', { name: 'Sign in', exact: true })
  await expect(signIn).toBeVisible()
  const shape = await rowShape(spotify)

  expect(shape.toggleFirst).toBe(true)
  expect(mcp.toggleFirst).toBe(true)
  expect(shape.badge).toBe(mcp.badge)
  expect(shape.actionRoles[0]).toBe('switch')
  expect(mcp.actionRoles).toContain('switch')
  expect(shape.notes.map((note) => note.replace(/https?:\S+/, 'URI'))).toEqual(
    mcp.notes.map((note) => note.replace(/https?:\S+/, 'URI')),
  )
  expect(await signInPlace(spotify, signIn)).toEqual(mcpSignIn)
  await expect(main.getByRole('button', { name: /^Sources/, expanded: true })).toBeVisible()
})
