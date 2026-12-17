import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext, Download, Page } from '@playwright/test'
import type { AuditPage, Task } from '@seti/shared'
import { paths } from './env.js'
import { apiData, expect } from './fixtures.js'
import { projectDir } from './sessions.js'

/** A terminal session seeded to import, then export and load again. */
export interface MovedSession {
  id: string
  title: string
  prompt: string
  reply: string
}

/** Writes a two-line Claude Code session for the checkout, under a title no other test uses. */
export function seedMovedSession(): MovedSession {
  const tag = randomUUID().slice(0, 8)
  const session = {
    id: randomUUID(),
    title: `E2E moved ${tag}`,
    prompt: `Tidy the README ${tag}`,
    reply: `The README is tidy ${tag}.`,
  }
  const base = {
    isSidechain: false,
    userType: 'external',
    cwd: paths.checkout,
    sessionId: session.id,
    version: '2.1.0',
  }
  const start = Date.now() - 3_600_000
  const asked = randomUUID()
  const lines: Record<string, unknown>[] = [
    {
      ...base,
      type: 'user',
      uuid: asked,
      parentUuid: null,
      timestamp: new Date(start).toISOString(),
      message: { role: 'user', content: session.prompt },
    },
    {
      ...base,
      type: 'assistant',
      uuid: randomUUID(),
      parentUuid: asked,
      timestamp: new Date(start + 60_000).toISOString(),
      message: { role: 'assistant', content: [{ type: 'text', text: session.reply }] },
    },
  ]
  const dir = projectDir(paths.checkout)
  fs.mkdirSync(dir, { recursive: true })
  const text = [...lines, { type: 'custom-title', customTitle: session.title, sessionId: session.id }]
  fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), `${text.map((line) => JSON.stringify(line)).join('\n')}\n`)
  return session
}

/** Imports the seeded session as the agent to export. */
export async function importMoved(request: APIRequestContext, session: MovedSession): Promise<Task> {
  const res = await request.post(`/api/sessions/${session.id}/import`, { data: { title: session.title, pr_urls: [] } })
  expect(res.ok(), await res.text()).toBe(true)
  return ((await res.json()) as { data: Task }).data
}

/** Saves the download where the test keeps its files, under the name Seti gave it. */
export async function savedFile(download: Download, dir: string): Promise<string> {
  const file = path.join(dir, download.suggestedFilename())
  await download.saveAs(file)
  return file
}

/** The agent loaded from the file: the one with the title that is not the exported one. */
export async function loadedAgent(request: APIRequestContext, source: Task): Promise<Task> {
  let found: Task | undefined
  await expect(async () => {
    const tasks = await apiData<Task[]>(request, '/tasks')
    found = tasks.find((task) => task.title === source.title && task.id !== source.id)
    expect(found).toBeDefined()
  }).toPass()
  if (found === undefined) {
    throw new Error('No agent was loaded from the file')
  }
  return found
}

/** Both audit events, with sizes and never the conversation. */
export async function expectAudited(request: APIRequestContext, source: Task, loaded: Task, prompt: string) {
  const exported = await apiData<AuditPage>(request, '/audit?kind=task.exported&limit=20')
  expect(exported.events.some((event) => event.subject_id === source.id)).toBe(true)
  const imported = await apiData<AuditPage>(request, '/audit?kind=task.imported_file&limit=20')
  const event = imported.events.find((each) => each.subject_id === loaded.id)
  expect(event?.detail).toMatchObject({ lines: 2, messages: 2 })
  expect(JSON.stringify(event)).not.toContain(prompt)
}

/** Holds the page's export request until `release`, so the test sees Export while it prepares. */
export async function holdExport(page: Page): Promise<() => void> {
  let release = (): void => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/tasks/*/export', async (route) => {
    await gate
    await route.continue()
  })
  return release
}
