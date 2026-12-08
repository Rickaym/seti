import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { apiData, expect } from './fixtures.js'

interface PadTab {
  id: string
  name: string
}

const PADS = '/api/mods/text-pad/pads'

/** The pads on the server, in their tab order. */
export async function padTabs(request: APIRequestContext): Promise<PadTab[]> {
  return (await apiData<{ pads: PadTab[] }>(request, '/mods/text-pad/pads')).pads
}

/** The id of the pad called `name`, or of the first pad. */
async function padId(request: APIRequestContext, name?: string): Promise<string> {
  const pads = await padTabs(request)
  const pad = name === undefined ? pads[0] : pads.find((one) => one.name === name)
  expect(pad, `a pad called ${name ?? 'anything'}`).toBeDefined()
  return pad?.id ?? ''
}

/** A pad's text as the server holds it; the first pad's when no name is given. */
export async function padText(request: APIRequestContext, name?: string): Promise<string> {
  const id = await padId(request, name)
  return (await apiData<{ text: string }>(request, `/mods/text-pad/pads/${id}`)).text
}

/** Replaces a pad's text on the server, as another device does; the first pad's by default. */
export async function savePad(request: APIRequestContext, text: string, name?: string): Promise<void> {
  const response = await request.put(`${PADS}/${await padId(request, name)}`, { data: { text } })
  expect(response.status(), await response.text()).toBe(200)
}

/** Leaves one empty pad called Pad on the server, so the next test starts clean. */
export async function clearPad(request: APIRequestContext): Promise<void> {
  const [first, ...rest] = await padTabs(request)
  for (const pad of rest) {
    const response = await request.delete(`${PADS}/${pad.id}`)
    expect(response.status(), await response.text()).toBe(200)
  }
  if (first !== undefined && first.name !== 'Pad') {
    const response = await request.patch(`${PADS}/${first.id}`, { data: { name: 'Pad' } })
    expect(response.status(), await response.text()).toBe(200)
  }
  await savePad(request, '')
}

/** Waits until the server holds a pad's text, which the pad saves a moment after typing. */
export async function expectSaved(request: APIRequestContext, text: string, name?: string): Promise<void> {
  await expect.poll(async () => padText(request, name)).toBe(text)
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
