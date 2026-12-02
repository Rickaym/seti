import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { apiData, expect } from './fixtures.js'

/** Empties the pad on the server, so the next test starts clean. */
export async function clearPad(request: APIRequestContext): Promise<void> {
  const response = await request.put('/api/mods/text-pad/text', { data: { text: '' } })
  expect(response.status(), await response.text()).toBe(200)
}

/** Waits until the server holds the pad's text, which the pad saves a moment after typing. */
export async function expectSaved(request: APIRequestContext, text: string): Promise<void> {
  await expect.poll(async () => (await apiData<{ text: string }>(request, '/mods/text-pad/text')).text).toBe(text)
}

/** The pad's text area. */
export const pad = (page: Page | Locator) => page.getByRole('textbox', { name: 'Pad' })

/** An entry as the runbook route takes it. */
interface RunbookEntryInput {
  command: string
  title?: string
  tags?: string[]
}

/** Deletes every runbook entry on the server, so the next test starts clean. */
export async function clearRunbook(request: APIRequestContext): Promise<void> {
  const { entries } = await apiData<{ entries: { id: string }[] }>(request, '/mods/text-pad/runbook')
  for (const { id } of entries) {
    const response = await request.delete(`/api/mods/text-pad/runbook/${id}`)
    expect(response.status(), await response.text()).toBe(200)
  }
}

/** Adds runbook entries through the route the palette uses. */
export async function addRunbook(request: APIRequestContext, entries: RunbookEntryInput[]): Promise<void> {
  const response = await request.post('/api/mods/text-pad/runbook', { data: { entries } })
  expect(response.status(), await response.text()).toBe(200)
}

/** The runbook palette. */
export const runbookIn = (page: Page) => page.getByRole('dialog', { name: 'Runbook' })
