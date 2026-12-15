import { randomUUID } from 'node:crypto'
import { auditQuery, type FolderRenameResult, type Task, type Workspace, type WorkspaceEntry } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { archiveTask, unarchiveTask } from '../archive.js'
import { tasks } from '../db.js'
import { auditEvents } from '../store/audit.js'
import { userApi } from '../test-api.js'
import { EA_AUTH } from '../test-auth.js'

const app = createApp()
const { send } = userApi(app)

async function newWorkspace(): Promise<Workspace> {
  const reply = await send<Workspace>('POST', '/workspaces', { name: `Folders ${randomUUID().slice(0, 8)}` })
  expect(reply.status).toBe(200)
  return reply.data
}

async function newAgent(title: string, workspaceId?: string): Promise<string> {
  const id = randomUUID()
  await tasks.insert({ id, title, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  if (workspaceId !== undefined) {
    expect((await send('PATCH', `/tasks/${id}`, { workspace_id: workspaceId })).status).toBe(200)
  }
  return id
}

const folderOf = async (id: string) => (await tasks.get(id))?.folder

const setFolder = async (id: string, folder: unknown, auth?: Record<string, string>) =>
  send<Task>('PATCH', `/tasks/${id}`, { folder }, auth)

const folderEvents = async () =>
  (await auditEvents.page(auditQuery.parse({ kind: 'task.folder_changed', limit: 100 }))).events.length

const rename = async (workspaceId: string, from: string, to: string) =>
  send<FolderRenameResult>('POST', `/workspaces/${workspaceId}/folders/rename`, { from, to })

describe('an agent in a list folder', () => {
  it('takes a cleaned path, keeps its case, audits each change and clears with null', async () => {
    const id = await newAgent('Filed')
    expect(await folderOf(id)).toBeNull()
    const set = await setFolder(id, '  Customers / Acme\u200B ')
    expect(set.status).toBe(200)
    expect(set.data.folder).toBe('Customers/Acme')
    expect(await auditEvents.latest('task.folder_changed')).toMatchObject({
      subject_id: id,
      summary: 'Moved task "Filed" to folder "Customers/Acme"',
      detail: { folder: 'Customers/Acme', previous_folder: null },
    })
    expect((await setFolder(id, 'Customers\nInternal')).data.folder).toBe('Customers Internal')
    expect((await setFolder(id, null)).data.folder).toBeNull()
    expect(await auditEvents.latest('task.folder_changed')).toMatchObject({
      summary: 'Took task "Filed" out of folder "Customers Internal"',
      detail: { folder: null, previous_folder: 'Customers Internal' },
    })
  })

  it('refuses an empty name, a slash at either end, a third level and a long name', async () => {
    const id = await newAgent('Refused')
    await setFolder(id, 'Kept')
    for (const folder of ['', '   ', '/Acme', 'Acme/', 'A//B', 'A/B/C', 'x'.repeat(33), `ok/${'y'.repeat(33)}`, 3]) {
      expect((await setFolder(id, folder)).status, JSON.stringify(folder)).toBe(400)
    }
    expect((await setFolder(id, 'x'.repeat(32))).status).toBe(200)
    expect(await folderOf(id)).toBe('x'.repeat(32))
  })

  it('lets the EA move an agent, marked as the EA in the audit', async () => {
    const id = await newAgent('By voice')
    expect((await setFolder(id, 'Ops', EA_AUTH)).status).toBe(200)
    expect(await auditEvents.latest('task.folder_changed')).toMatchObject({ detail: { folder: 'Ops', via: 'ea' } })
  })

  it('keeps its folder through archive and restore and a move to another workspace', async () => {
    const workspace = await newWorkspace()
    const id = await newAgent('Kept filed')
    await setFolder(id, 'Research')
    await archiveTask(id, { actor: 'user', removeWorktree: false })
    expect(await folderOf(id)).toBe('Research')
    await unarchiveTask(id)
    expect(await folderOf(id)).toBe('Research')
    expect((await send('PATCH', `/tasks/${id}`, { workspace_id: workspace.id })).status).toBe(200)
    expect(await folderOf(id)).toBe('Research')
    const listed = (await send<WorkspaceEntry[]>('GET', '/workspaces')).data.find((w) => w.id === workspace.id)
    expect(listed?.agents).toBe(1)
  })
})

describe('renaming a list folder', () => {
  it('moves every agent in it and in its folders, ignoring case, with one audit entry', async () => {
    const workspace = await newWorkspace()
    const elsewhere = await newWorkspace()
    const top = await newAgent('Top', workspace.id)
    const nested = await newAgent('Nested', workspace.id)
    const shouting = await newAgent('Shouting', workspace.id)
    const other = await newAgent('Other', workspace.id)
    const away = await newAgent('Away', elsewhere.id)
    await setFolder(top, 'Customers')
    await setFolder(nested, 'Customers/Acme')
    await setFolder(shouting, 'CUSTOMERS')
    await setFolder(other, 'Customers Two')
    await setFolder(away, 'Customers')
    const before = await folderEvents()

    const reply = await rename(workspace.id, 'customers', 'Clients')
    expect(reply.data).toEqual({ moved: 3 })
    expect(await folderOf(top)).toBe('Clients')
    expect(await folderOf(nested)).toBe('Clients/Acme')
    expect(await folderOf(shouting)).toBe('Clients')
    expect(await folderOf(other)).toBe('Customers Two')
    expect(await folderOf(away)).toBe('Customers')
    expect(await folderEvents()).toBe(before)
    expect(await auditEvents.latest('workspace.folder_renamed')).toMatchObject({
      subject_id: workspace.id,
      summary: `Renamed folder "customers" to "Clients" in workspace "${workspace.name}"`,
      detail: { folder: 'Clients', previous_folder: 'customers', agents: 3 },
    })

    expect((await rename(workspace.id, 'Clients/Acme', 'Clients/Acme Corp')).data).toEqual({ moved: 1 })
    expect(await folderOf(nested)).toBe('Clients/Acme Corp')
    expect((await rename(workspace.id, 'Nobody', 'Somebody')).data).toEqual({ moved: 0 })
  })

  it('refuses a rename that nests too deep, a bad name and a missing workspace', async () => {
    const workspace = await newWorkspace()
    const nested = await newAgent('Deep', workspace.id)
    await setFolder(nested, 'Customers/Acme')
    const deep = await rename(workspace.id, 'Customers', 'Old/Customers')
    expect(deep.status).toBe(400)
    expect(deep.error).toMatch(/levels deep/)
    expect(await folderOf(nested)).toBe('Customers/Acme')
    expect((await rename(workspace.id, 'Customers', '')).status).toBe(400)
    expect((await rename(workspace.id, 'Customers', 'A/B/C')).status).toBe(400)
    expect((await rename('no-such-workspace', 'Customers', 'Clients')).status).toBe(404)
  })
})
