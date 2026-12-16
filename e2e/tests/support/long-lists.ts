import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test'
import type { AgentStorage, ArchivedTaskEntry, Envelope, Share, ShareList, StorageOverview } from '@seti/shared'
import { seedIdleAgent } from './agent-chrome.js'
import { stopAndArchive } from './archive-agents.js'
import { apiData } from './fixtures.js'
import { fetchFresh } from './subtasks.js'

/** Rows in a long list, as years of use leave archived agents, measured agents and shares. */
export const LONG = 2000
/** Fewer than this many rows may mount, however long the list. */
export const MOUNTED_MAX = 120

const numbered = (count: number) => Array.from({ length: count }, (_, i) => i + 1)

/** Archives a new idle agent and returns its archived entry, the sample for a long list. */
export async function archivedSample(request: APIRequestContext, title: string): Promise<ArchivedTaskEntry> {
  const id = await seedIdleAgent(title)
  await stopAndArchive(request, [id])
  const sample = (await apiData<ArchivedTaskEntry[]>(request, '/tasks/archived')).find((task) => task.id === id)
  if (sample === undefined) {
    throw new Error(`agent ${id} is not in the archived list`)
  }
  return sample
}

/** The archived list answers with `count` copies of a real entry, each its own agent. */
export async function longArchivedList(page: Page, sample: ArchivedTaskEntry, count: number): Promise<void> {
  const entries = numbered(count).map((n) => ({
    ...sample,
    id: `archived-${String(n)}`,
    title: `Archived ${String(n)}`,
  }))
  await page.route('**/api/tasks/archived', async (route) => {
    const response = await fetchFresh(route)
    const body = (await response.json()) as Envelope<ArchivedTaskEntry[]>
    await route.fulfill({ response, json: { ...body, data: entries } })
  })
}

const agentStorage = (n: number): AgentStorage => ({
  task_id: `storage-${String(n)}`,
  title: `Stored ${String(n)}`,
  workspace_id: 'default',
  state: 'archived',
  last_activity: new Date(Date.now() - n * 60_000).toISOString(),
  size: { bytes: (LONG + 1 - n) * 1_000_000, files: 10, capped: false, measured_at: new Date().toISOString() },
  rebuildable_bytes: 0,
  folders: [],
  root: null,
  clean_kept_until: null,
  move: null,
  nightly_freed_week_bytes: 0,
  nightly_out: null,
  nightly_kept: [],
  stale_clones: [],
  stale_clone_count: 0,
})

/** Opens a folded settings card, which stays open once this browser opened it. */
export async function openCard(card: Locator, title: string): Promise<void> {
  const toggle = card.getByRole('button', { name: new RegExp(`^(Show|Hide) ${title}$`) })
  await expect(toggle).toBeVisible()
  if ((await toggle.getAttribute('aria-expanded')) === 'false') {
    await toggle.click()
  }
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
}

/** The storage overview lists `count` measured agents, largest first. */
export async function longStorageList(page: Page, count: number): Promise<void> {
  const agents = numbered(count).map(agentStorage)
  await page.route('**/api/storage', async (route) => {
    const response = await fetchFresh(route)
    const body = (await response.json()) as Envelope<StorageOverview>
    await route.fulfill({ response, json: { ...body, data: { ...body.data, agents, measuring: false } } })
  })
}

const share = (n: number): Share => {
  const at = new Date(Date.now() - n * 3_600_000).toISOString()
  return {
    id: `share-${String(n)}`,
    task_id: 'shared-agent',
    task_title: 'Shared agent',
    root: 'work',
    path: `notes/report-${String(n)}.md`,
    name: `report-${String(n)}.md`,
    kind: 'markdown',
    size: 1200,
    assets: 0,
    version: 1,
    created_at: at,
    updated_at: at,
    expires_at: new Date(Date.parse(at) - 86_400_000).toISOString(),
    revoked_at: null,
    scan_override: false,
    view_count: 0,
    recent_views: [],
    link_preview: false,
    render: false,
    follow: false,
    published_at: at,
    held: null,
    unfurl_count: 0,
    recent_unfurls: [],
    preview: { label: '', note: null, error: null, images: 0, card: false },
  }
}

/** The share list holds `count` expired links. */
export async function longShareList(page: Page, count: number): Promise<void> {
  const shares = numbered(count).map(share)
  await page.route('**/api/shares', async (route) => {
    const data: ShareList = { enabled: true, shares }
    await route.fulfill({ json: { data, meta: {} } })
  })
}
