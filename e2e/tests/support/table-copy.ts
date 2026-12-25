import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'
import { expect } from './fixtures.js'

const SESSION = 'table-copy-session'

/** A reply with a Markdown table whose cells hold code, bold text and a link. */
const TABLE_REPLY = [
  'Here is the load by service:',
  '',
  '| Service | Owner | Requests | Notes |',
  '| --- | --- | ---: | --- |',
  '| api | `team-core` | 1,204 | see [the runbook](https://example.com/runbook) |',
  '| web | **ui** | 87 | quiet week |',
  '',
  'Ask if you want the raw numbers.',
].join('\n')

/** The tab-separated text Copy table puts on the clipboard for TABLE_REPLY. */
export const TABLE_TSV = [
  'Service\tOwner\tRequests\tNotes',
  'api\tteam-core\t1,204\tsee the runbook',
  'web\tui\t87\tquiet week',
].join('\n')

/** What a selection of the whole table copies: the same rows, with the link's reference mark. */
export const SELECTED_TSV = TABLE_TSV.replace('see the runbook', 'see the runbook[1]')

const assistant = (text: string) => ({
  type: 'assistant',
  message: { id: randomUUID(), type: 'message', role: 'assistant', model: 'claude', content: [{ type: 'text', text }] },
  parent_tool_use_id: null,
  session_id: SESSION,
  uuid: randomUUID(),
})

/** An idle agent whose one reply holds a table. */
export async function seedTableReply(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const start = Date.now() - 10 * 60_000
  await db.idleTask(id, title, paths.checkout, new Date(start).toISOString())
  await db.message(id, 'prompt', JSON.stringify({ text: 'How busy is each service?' }), new Date(start).toISOString())
  await db.message(id, 'sdk', JSON.stringify(assistant(TABLE_REPLY)), new Date(start + 2000).toISOString())
  await db.close()
  return id
}

/** The box of the transcript's table, which holds its Copy table button. */
export const tableBlock = (page: Page): Locator =>
  page.getByRole('region', { name: 'Transcript' }).locator('[data-table-block]')

/** The plain and HTML flavours on the clipboard. */
export async function clipboardFlavours(page: Page): Promise<{ text: string; html: string }> {
  return page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    const read = async (type: string) => (item?.types.includes(type) === true ? (await item.getType(type)).text() : '')
    return { text: await read('text/plain'), html: await read('text/html') }
  })
}

/** Selects the whole table as a drag would, then copies it with the keyboard's Copy. */
export async function copySelectedTable(page: Page, block: Locator): Promise<void> {
  await block.locator('table').evaluate((table) => {
    const range = document.createRange()
    range.selectNodeContents(table)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  })
  await page.keyboard.press('ControlOrMeta+C')
}

/** Where an element is laid out on the page. */
export async function boxOf(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await locator.boundingBox()
  expect(box, 'the element is laid out').not.toBeNull()
  return box ?? { x: 0, y: 0, width: 0, height: 0 }
}
