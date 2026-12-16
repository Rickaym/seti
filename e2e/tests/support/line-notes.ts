import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { paths } from './env.js'
import { expect } from './fixtures.js'

/** A small Python file of `count` numbered lines. */
export function pythonLines(count: number): string {
  const lines = Array.from({ length: count }, (_, i) => `value_${String(i + 1)} = ${String(i + 1)}`)
  return `${lines.join('\n')}\n`
}

/** Puts a text file on the composer through the Attach button's picker. */
export async function attachText(page: Page, name: string, text: string, touch: boolean) {
  const chooser = page.waitForEvent('filechooser')
  const attach = page.getByRole('button', { name: 'Attach', exact: true })
  await (touch ? attach.tap() : attach.click())
  await (await chooser).setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
  await expect(page.getByRole('listitem', { name }).getByRole('button', { name: `Rename ${name}` })).toBeVisible()
}

/** The notes dialog of a text file, and its list of lines. */
export function notesDialog(
  page: Page,
  name: string,
): { dialog: Locator; lines: Locator; line: (n: number) => Locator } {
  const dialog = page.getByRole('dialog', { name: `Mark up ${name}` })
  const lines = dialog.getByRole('listbox', { name: `Lines of ${name}` })
  return { dialog, lines, line: (n) => lines.locator(`[data-line="${String(n)}"]`) }
}

/** A sent file as it landed in the agent's workspace. */
export const landed = (id: string, name: string) =>
  fs.readFileSync(path.join(paths.setiHome, 'workspace', id, 'uploads', name), 'utf8')
