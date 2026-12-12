import type { Locator, Page } from '@playwright/test'
import { changedFile, diffCard } from './calm-diff.js'
import { agentPanel } from './calm-panel.js'
import { expect } from './fixtures.js'

/** The foot of the Diff tab that counts the notes and sends or discards them. */
export const reviewBar = (page: Page) => agentPanel(page).getByRole('region', { name: 'Review notes' })

/** A saved note or the field it is written in, by the line or range it covers, such as "line 7". */
export const noteOn = (page: Page, file: string, lines: string) =>
  diffCard(page, file).getByRole('group', { name: `Note on ${lines}`, exact: true })

/** The add control of one line of a file's diff, such as "line 7" or "removed line 7". */
export const addControl = (page: Page, file: string, line: string) =>
  diffCard(page, file).getByRole('button', { name: `Add a note on ${line}`, exact: true })

/** The user's own messages in the open agent's transcript that carry `text`. */
export const ownMessages = (page: Page, text: string) =>
  page.getByRole('main').locator('[data-own-message]').filter({ hasText: text })

/** Picks the file in the changed list and waits for its diff. */
export async function openFile(page: Page, file: string, tap = false): Promise<Locator> {
  const row = changedFile(page, file)
  await (tap ? row.tap() : row.click())
  const card = diffCard(page, file)
  await expect(card.getByRole('button', { name: /^Add a note on / }).first()).toBeAttached()
  return card
}

/** A note to write: the file, the line or range its field is open on, and what it says. */
export interface NoteText {
  file: string
  lines: string
  text: string
}

/** Writes the note in the open field for its lines and saves it, by tap on a phone. */
export async function writeNote(page: Page, { file, lines, text }: NoteText, tap = false): Promise<void> {
  const editor = noteOn(page, file, lines)
  await editor.getByRole('textbox').fill(text)
  const save = editor.getByRole('button', { name: 'Save' })
  await (tap ? save.tap() : save.click())
  await expect(noteOn(page, file, lines)).toContainText(text)
}
