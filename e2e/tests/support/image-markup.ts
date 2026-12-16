import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import type { MessagePage, PromptPayload } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { apiData, expect } from './fixtures.js'

const SEEDED = 'Seeded prompt for markup.'

/** An idle agent with one prompt, open in the page. */
export async function openMarkupTask(page: Page): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, 'Markup', paths.checkout, at)
  await db.message(id, 'prompt', JSON.stringify({ text: SEEDED }), at)
  await db.close()
  await page.goto(`/#agents/${id}`)
  await expect(page.getByText(SEEDED)).toBeVisible()
  return id
}

/** A screenshot-like image the browser encodes: a light page with a dark bar across it. */
export async function makeImage(page: Page, size: { width: number; height: number }, mime: string): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ({ width, height, type }) => {
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext('2d')
      if (ctx === null) {
        throw new Error('no 2d context')
      }
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, width, height)
      ctx.fillStyle = 'black'
      ctx.fillRect(0, 0, width, height / 8)
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type })).arrayBuffer())
      return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
    },
    { ...size, type: mime },
  )
  return Buffer.from(base64, 'base64')
}

/** Width and height from a PNG's header. */
export function pngSize(png: Buffer): { width: number; height: number } {
  expect(png.subarray(1, 4).toString('latin1'), 'a PNG').toBe('PNG')
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

/** Puts a file on the composer through the Attach button's picker. */
export async function attachImage(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
  touch: boolean,
) {
  const chooser = page.waitForEvent('filechooser')
  const attach = page.getByRole('button', { name: 'Attach', exact: true })
  await (touch ? attach.tap() : attach.click())
  await (await chooser).setFiles(file)
}

/** The dialog that opens from an image chip's Mark up button, and its canvas. */
export function markupDialog(page: Page, name: string): { dialog: Locator; canvas: Locator } {
  const dialog = page.getByRole('dialog', { name: `Mark up ${name}` })
  return { dialog, canvas: dialog.getByLabel(`Marking up ${name}`) }
}

/** A point on the canvas as a share of its shown width and height. */
export async function canvasPoint(canvas: Locator, fx: number, fy: number): Promise<{ x: number; y: number }> {
  const box = await canvas.boundingBox()
  expect(box, 'the canvas is on screen').not.toBeNull()
  const { x = 0, y = 0, width = 0, height = 0 } = box ?? {}
  return { x: x + width * fx, y: y + height * fy }
}

/** The agent's second prompt once it arrived: the first is the seeded one. */
export async function sentPrompt(page: Page, id: string): Promise<PromptPayload> {
  const prompts = async () =>
    (await apiData<MessagePage>(page.request, `/tasks/${id}/messages?limit=50`)).messages.flatMap((row) =>
      row.kind === 'prompt' ? [row.payload] : [],
    )
  await expect.poll(async () => (await prompts()).length).toBe(2)
  return (await prompts())[1] ?? { text: '' }
}

/** The file the agent's second prompt carried, as it landed in the agent's workspace. */
export async function sentFile(page: Page, id: string): Promise<{ name: string; bytes: Buffer }> {
  const name = (await sentPrompt(page, id)).attachments?.[0]?.name ?? ''
  return { name, bytes: fs.readFileSync(path.join(paths.setiHome, 'workspace', id, 'uploads', name)) }
}
