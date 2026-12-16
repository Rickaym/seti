import { type APIRequestContext, type Page, expect } from '@playwright/test'

/** Turns the sample mod off and puts its settings back, so the next test starts clean. */
export async function resetSampleMod(request: APIRequestContext): Promise<void> {
  await request.patch('/api/mods/sample', {
    data: {
      enabled: false,
      settings: { greeting: 'Hello', loud: false, card: 'off' },
      notifications: { hello: true },
    },
  })
}

/** Turns a mod on or off through the API, as Settings, Mods does. */
export async function setModEnabled(request: APIRequestContext, id: string, enabled: boolean): Promise<void> {
  const response = await request.patch(`/api/mods/${id}`, { data: { enabled } })
  expect(response.status(), await response.text()).toBe(200)
}

/** A mod's switch on Settings, Mods, by the mod's name. */
export const modToggle = (page: Page, name: string) =>
  page.getByRole('region', { name: 'Mods' }).getByRole('button', { name, exact: true })

/** The sample mod's switch on Settings, Mods. */
export const sampleToggle = (page: Page) => modToggle(page, 'Sample')

/** A format switch of the Previews mod: PDF, Spreadsheets and CSV, or Mermaid. */
type PreviewFormat = 'pdf' | 'sheets' | 'mermaid'

/** Turns one format of the Previews mod on or off through the API, as its settings page does. */
export async function setPreviewFormat(request: APIRequestContext, format: PreviewFormat, on: boolean): Promise<void> {
  const response = await request.patch('/api/mods/previews', { data: { settings: { [format]: on } } })
  expect(response.status(), await response.text()).toBe(200)
}

/** Puts the Previews mod back on with every format on, so the next test starts clean. */
export async function resetPreviews(request: APIRequestContext): Promise<void> {
  const response = await request.patch('/api/mods/previews', {
    data: { enabled: true, settings: { pdf: true, sheets: true, mermaid: true } },
  })
  expect(response.status(), await response.text()).toBe(200)
}

/** Turns the Rich status mod on, with its source, the demo day under test, connected or not. */
export async function richStatusOn(request: APIRequestContext, connected: boolean, music = false): Promise<void> {
  const response = await request.patch('/api/mods/rich-status', {
    data: { enabled: true, settings: { wispr: connected, spotify: music, card: true } },
  })
  expect(response.status(), await response.text()).toBe(200)
}

/** Turns the Rich status mod off and puts its settings back, so the next test starts clean. */
export async function resetRichStatus(request: APIRequestContext): Promise<void> {
  await request.post('/api/mods/rich-status/self', { data: { clear: true } })
  await request.patch('/api/mods/rich-status', {
    data: { enabled: false, settings: { wispr: false, spotify: false, card: true } },
  })
  await request.put('/api/mod-oauth/rich-status/spotify/client', { data: { client_id: null } })
}

/** A zone where it is mid-morning now, so the demo day never straddles the browser's midnight. */
export function midMorningZone(now = new Date()): string {
  const ahead = ((10 - now.getUTCHours() + 36) % 24) - 12
  return ahead >= 0 ? `Etc/GMT-${String(ahead)}` : `Etc/GMT+${String(-ahead)}`
}

/**
 * Answers the Rich status sources route with Wispr Flow failing for `error`, as a live Seti does
 * when its read is refused; the demo day under test never fails on its own.
 */
export async function wisprFails(page: Page, error: string): Promise<void> {
  const source = { id: 'wispr', label: 'Wispr Flow', state: 'error', synced_at: null, error, demo: false }
  await page.route('**/api/mods/rich-status/sources', async (route) => {
    await route.fulfill({ json: { data: { sources: [source] }, meta: {} } })
  })
}
