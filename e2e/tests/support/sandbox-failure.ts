import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

/** A file the sandbox kept from a sandboxed agent, and the folder Seti offers for it. */
export const SANDBOX_DENIAL = {
  error: "Error: EACCES: permission denied, open '/srv/team/reports/q3.csv'",
  title: 'The sandbox kept /srv/team/reports/q3.csv from the agent.',
  folder: '/srv/team/reports',
}

/** Advice to take the agent out of the sandbox, which no failure gives. */
export const LEAVE_SANDBOX = /turn (?:it|the sandbox) off|sandbox off|without the sandbox|outside the sandbox/i

/** A sandboxed agent whose last turn failed on a path its sandbox kept out. */
export async function seedSandboxDenial(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  const at = new Date().toISOString()
  await db.idleTask(id, title, paths.checkout, { at, status: 'error', sandbox: true })
  await db.run('UPDATE task SET last_error = ? WHERE id = ?', SANDBOX_DENIAL.error, id)
  await db.message(id, 'prompt', JSON.stringify({ text: 'Summarise the quarterly report' }), at)
  await db.close()
  return id
}

export const turnFailed = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Turn failed' })

/** The failure names the path, offers its folder read only, and says nothing of the sandbox off. */
export async function expectFolderRemedy(page: Page, open: (button: ReturnType<Page['getByRole']>) => Promise<void>) {
  const notice = turnFailed(page)
  await expect(notice).toContainText(SANDBOX_DENIAL.title)
  await expect(notice).not.toContainText(LEAVE_SANDBOX)
  const add = notice.getByRole('button', { name: 'Add folder' })
  await open(add)
  const path = page.getByRole('dialog').getByLabel('Folder path')
  await expect(path).toHaveValue(SANDBOX_DENIAL.folder)
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Read only' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
}
