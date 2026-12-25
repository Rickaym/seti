import type { Page } from '@playwright/test'
import type { MailThreading, MailThreadingReason } from '@seti/shared'
import { openAgentSettings } from './agent-settings.js'
import { openSeedDb } from './db.js'
import { expect } from './fixtures.js'
import { seedThreadAgent, shot } from './thread-replies.js'

/** The Channels page shows Mail replies off; a tap or click turns it on, and back off. */
export async function expectMailRepliesSwitch(page: Page, tap: boolean): Promise<void> {
  await page.goto('/#settings/channels')
  const mail = page.getByRole('switch', { name: 'Mail replies' })
  await mail.scrollIntoViewIfNeeded()
  await expect(mail).not.toBeChecked()
  await expect(page.getByRole('main')).toContainText('it reads no other mail')
  await shot(page, 'mail-replies-off')
  await (tap ? mail.tap() : mail.click())
  await expect(mail).toBeChecked()
  await shot(page, 'mail-replies-on')
  await (tap ? mail.tap() : mail.click())
  await expect(mail).not.toBeChecked()
}

/** An agent following one Gmail thread, written in an hour ago; its Slack thread has ended. */
export async function seedMailFollower(title: string, thread: string): Promise<string> {
  const id = await seedThreadAgent(title, `C0GM${thread.slice(-7).toUpperCase()}`)
  const at = new Date(Date.now() - 3_600_000 + 60_000).toISOString()
  const db = openSeedDb()
  await db.run(
    `INSERT INTO thread_follow (task_id, service, space, container, thread, since, url, last_sent_at,
       last_activity_at, created_at) VALUES (?, 'gmail', '', ?, ?, ?, NULL, ?, ?, ?)`,
    id,
    thread,
    thread,
    thread,
    at,
    at,
    at,
  )
  await db.run(
    `UPDATE thread_follow SET stopped_at = ?, stop_reason = 'user' WHERE task_id = ? AND service = 'slack'`,
    at,
    id,
  )
  await db.close()
  return id
}

/** The Team tab lists the Gmail thread with when it ends; Stop removes it. */
export async function stopFollowedMail(page: Page, id: string, tap: boolean): Promise<void> {
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Team')
  const threads = page.getByTestId('task-threads')
  await expect(threads).toContainText('Gmail thread')
  await expect(threads).toContainText('ends in 23 h')
  await shot(page, 'gmail-followed')
  const stop = threads.getByRole('button', { name: 'Stop following Gmail thread' })
  await (tap ? stop.tap() : stop.click())
  await expect(page.getByTestId('task-threads')).toHaveCount(0)
}

const NOT_CHECKED: MailThreading = { state: 'not_checked', detail: null }

const checkedAs = (reason: MailThreadingReason | null): MailThreading => ({
  state: reason === null ? 'ready' : 'not_ready',
  detail: {
    checked_at: new Date().toISOString(),
    reason,
    scopes: ['mail.google.com', 'openid'],
    send: true,
    read: true,
    settings: true,
    profile: reason === null ? '2xx' : '4xx',
  },
})

const LINE = 'Threaded replies:'

/**
 * The Gmail row's threaded replies line, with the server's answers faked: not checked, then a
 * Check that finds the Gmail API off, then one that finds it ready; never styled as an error.
 */
export async function expectThreadedStates(page: Page, tap: boolean): Promise<void> {
  const answers = [checkedAs('api_disabled'), checkedAs(null)]
  const mail = { on: false, signed_in: true, read_at: null, error: null, stale: false, threaded: NOT_CHECKED }
  await page.route(/\/api\/channels\/mail-replies$/, async (route) => route.fulfill({ json: { data: mail, meta: {} } }))
  await page.route(/\/api\/channels\/mail-replies\/check$/, async (route) =>
    route.fulfill({ json: { data: answers.shift(), meta: {} } }),
  )
  await page.goto('/#settings/channels')
  const line = page.getByTestId('mail-threading')
  await line.scrollIntoViewIfNeeded()
  await expect(line).toHaveText(`${LINE} Not checked`)
  const check = page.getByRole('button', { name: 'Check', exact: true })
  await (tap ? check.tap() : check.click())
  await expect(line).toHaveText(`${LINE} Not ready: enable the Gmail API in your Google Cloud project`)
  await expect(line).not.toHaveClass(/destructive/)
  await shot(page, 'mail-threading-not-ready')
  await (tap ? check.tap() : check.click())
  await expect(line).toHaveText(`${LINE} Ready`)
  await shot(page, 'mail-threading-ready')
}

/** A real Check on a host with no Gmail sign-in: Seti calls no one and says why it is not ready. */
export async function expectThreadedCheckWithoutSignIn(page: Page, tap: boolean): Promise<void> {
  await page.goto('/#settings/channels')
  const line = page.getByTestId('mail-threading')
  await line.scrollIntoViewIfNeeded()
  const check = page.getByRole('button', { name: 'Check', exact: true })
  await (tap ? check.tap() : check.click())
  await expect(line).toHaveText(`${LINE} Not ready: the host has not signed in to the Gmail MCP server`)
}

const FAILED = "Google's Gmail server could not get_thread: Action could not be completed."

/** The switch, while on, says when Seti last read, that it stopped checking and why a read failed. */
export async function expectMailReadState(page: Page): Promise<void> {
  const read_at = new Date(Date.now() - 20 * 60_000).toISOString()
  const state = { on: true, signed_in: true, read_at, error: FAILED, stale: true, threaded: NOT_CHECKED }
  await page.route(/\/api\/channels\/mail-replies$/, async (route) =>
    route.fulfill({ json: { data: state, meta: {} } }),
  )
  await page.goto('/#settings/channels')
  const read = page.getByTestId('mail-replies-read')
  await read.scrollIntoViewIfNeeded()
  await expect(read).toHaveText('Last read 20m ago. Seti has not checked for new mail in over 15 minutes.')
  await expect(page.getByTestId('mail-replies-error')).toHaveText(`Last read failed: ${FAILED}`)
  await shot(page, 'mail-replies-failed')
}

/** A followed Gmail thread whose last read failed says so on its row, with the reason on hover. */
export async function expectUnreadFollow(page: Page, id: string, tap: boolean): Promise<void> {
  const db = openSeedDb()
  await db.run(`UPDATE thread_follow SET read_error = ? WHERE task_id = ? AND service = 'gmail'`, FAILED, id)
  await db.close()
  await page.goto(`/#agents/${id}`)
  await openAgentSettings(page, 'Team')
  const failed = page.getByTestId('task-threads').getByTestId('thread-read-error')
  await expect(failed).toHaveText('not read')
  if (!tap) {
    await failed.hover()
    await expect(page.getByRole('tooltip')).toContainText(`Seti could not read this thread: ${FAILED}`)
  }
  await shot(page, 'gmail-follow-not-read')
}
