import type { Page } from '@playwright/test'
import type { ChangelogStatus, SetiReleaseNotes, SetiUpdate } from '@seti/shared'

let made = 0

/** A release version no other test uses, so a dismissal in one never hides another's notice. */
export const freshRelease = (): string => {
  made += 1
  return `9.${String(Date.now() % 1_000_000)}.${String(process.pid % 1000)}${String(made)}`
}

/** Notes with an upgrade note, a feature, and a fix whose text holds raw HTML and Markdown. */
export const notesOf = (version: string): SetiReleaseNotes[] => [
  {
    version,
    upgrade_notes: ['Re-pair the phone app once after upgrading.'],
    changes: [
      { title: 'Features', items: ['about: a release install says when a newer Seti is out (#40)'] },
      { title: 'Fixes', items: ['chat: <b>raw</b> stays text, and **this** is bold (#42)'] },
    ],
  },
]

/** The update a release install reports while `version` is out, with `notes` as read. */
export const releaseUpdate = (version: string, notes: SetiReleaseNotes[] | null): SetiUpdate => ({
  state: 'available',
  branch: 'main',
  latest: null,
  behind: null,
  notable: null,
  checked_at: new Date().toISOString(),
  error: null,
  command: 'seti upgrade',
  release: { version, url: `https://github.com/owner/seti/releases/tag/v${version}`, notes },
})

/** Makes this page's What's new see a release install with `update`; dismissals stay real. */
export async function serveReleaseUpdate(page: Page, update: SetiUpdate): Promise<void> {
  await page.route('**/api/mods/whats-new/update', async (route) => {
    const real = (await (await route.fetch()).json()) as { data: SetiUpdate }
    await route.fulfill({ json: { ...real, data: update } })
  })
  await page.route('**/api/mods/whats-new/status', async (route) => {
    const real = (await (await route.fetch()).json()) as { data: ChangelogStatus }
    await route.fulfill({ json: { ...real, data: { ...real.data, update } } })
  })
}
