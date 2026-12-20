import fs from 'node:fs'
import path from 'node:path'
import type { Options } from '@anthropic-ai/claude-agent-sdk'
import type * as Sdk from '@anthropic-ai/claude-agent-sdk'
import {
  roleLabel,
  type AccessDefault,
  type AuditPage,
  type ContextPack,
  type ContextPackSummary,
  type Task,
} from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { agentPathsOnDisk } from './agent-paths.js'
import { createApp } from './app.js'
import { removeTaskFiles } from './archive-files.js'
import { tasks } from './db.js'
import { livePacks } from './live-packs.js'
import { sessionOptions, setupKey } from './session-spec.js'
import { renderGuide, workspaceLine } from './seti-guide.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'
import { openWorkspace } from './workspace/engine.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-role-packs-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof Sdk>()),
  query: (_params: { prompt: unknown; options?: Options }) => {
    const session = (async function* () {
      await Promise.resolve()
      yield* []
    })()
    return Object.assign(session, { close: () => undefined })
  },
}))

const app = createApp()
const { send } = userApi(app)
const made: string[] = []

afterAll(async () => {
  for (const id of made) {
    const task = await tasks.get(id)
    if (task) {
      await removeTaskFiles(task)
    }
  }
  fs.rmSync(scratch, { recursive: true, force: true })
})

const newTask = async (title: string) => {
  const task = (await send<Task>('POST', '/tasks', { title, prompt: 'Hi', cwd: scratch })).data
  made.push(task.id)
  return task
}

const fresh = async (id: string) => {
  const task = await tasks.get(id)
  if (!task) {
    throw new Error('no task')
  }
  return task
}

async function appendOf(id: string): Promise<string> {
  const { systemPrompt } = await sessionOptions(await fresh(id), new AbortController())
  if (typeof systemPrompt !== 'object' || Array.isArray(systemPrompt) || systemPrompt.type !== 'preset') {
    throw new Error('no preset system prompt')
  }
  return systemPrompt.append ?? ''
}

const LEAD_TEXT = 'Lead: you run a stream of work and delegate it; you are not its implementer.\n- Hand it out.'

const newPack = async (name: string, body: string, kind: 'role' | 'reference' = 'role') =>
  (await send<ContextPack>('POST', '/context/packs', { name, description: '', body, kind })).data

const setRole = async (taskId: string, packId: string | null, auth = USER_AUTH) =>
  send<ContextPackSummary[]>('PUT', `/tasks/${taskId}/role`, { pack_id: packId }, auth)

const roleOf = async (taskId: string) =>
  (await send<ContextPackSummary[]>('GET', `/tasks/${taskId}/context-packs`)).data
    .filter((pack) => pack.kind === 'role')
    .map((pack) => pack.name)

const roleEvents = async () =>
  (await send<AuditPage>('GET', '/audit?kind=task.context_packs_changed&limit=50')).data.events
    .filter((event) => event.detail.pack_kind === 'role')
    .toReversed()

describe('roles', () => {
  it('none ship with Seti: the guide is its only pack, and a role is never linked by default', async () => {
    const packs = (await send<ContextPack[]>('GET', '/context/packs')).data
    expect(packs.filter((pack) => pack.kind === 'role')).toEqual([])
    expect(packs.filter((pack) => pack.builtin).map((pack) => pack.name)).toEqual(['Seti guide'])
    const own = await newPack('Default role', 'x')
    expect((await send('PUT', `/context/packs/${own.id}/default`, { linked_by_default: true })).status).toBe(400)
    const edit = { name: 'Default role', description: '', body: 'y' }
    expect((await send<ContextPack>('PUT', `/context/packs/${own.id}`, edit)).data.body).toBe('y')
    expect((await send('DELETE', `/context/packs/${own.id}`)).status).toBe(204)
  })
})

describe("an agent's role pack", () => {
  let leadId = ''
  let reviewerId = ''
  beforeAll(async () => {
    leadId = (await newPack('Lead', LEAD_TEXT)).id
    reviewerId = (await newPack('Reviewer', 'Reviewer: you review PRs.')).id
  })

  it('is one at most: linking another replaces it, null removes it, and reference packs are refused', async () => {
    const task = await newTask('Role basics')
    expect(await roleOf(task.id)).toEqual([])
    expect((await setRole(task.id, leadId)).status).toBe(200)
    expect(await roleOf(task.id)).toEqual(['Lead'])
    expect((await setRole(task.id, reviewerId)).data.filter((pack) => pack.kind === 'role')).toEqual([
      { id: reviewerId, name: 'Reviewer', kind: 'role' },
    ])
    const reference = await newPack('Role basics notes', 'notes', 'reference')
    expect((await setRole(task.id, reference.id)).status).toBe(400)
    expect((await setRole(task.id, '44444444-4444-4444-8444-444444444444')).status).toBe(404)

    const linked = (await send<ContextPackSummary[]>('GET', `/tasks/${task.id}/context-packs`)).data.map((p) => p.id)
    const twoRoles = await send('PUT', `/tasks/${task.id}/context-packs`, { pack_ids: [...linked, leadId] })
    expect(twoRoles.status).toBe(400)
    expect(await roleOf(task.id)).toEqual(['Reviewer'])

    expect((await setRole(task.id, null)).status).toBe(200)
    expect(await roleOf(task.id)).toEqual([])
  })

  it('is audited as a pack link of kind role, without the text, and skips a no-op', async () => {
    const task = await newTask('Role audit')
    const own = await newPack('Role audit role', 'Review every PR.')
    const before = (await roleEvents()).length
    await setRole(task.id, own.id)
    await setRole(task.id, own.id)
    await setRole(task.id, leadId)
    await setRole(task.id, null, EA_AUTH)
    const events = (await roleEvents()).slice(before)
    expect(events.map((event) => event.summary)).toEqual([
      'Role of "Role audit": Role audit role',
      'Role of "Role audit": Lead',
      'Role of "Role audit": none',
    ])
    expect(events[1]?.detail).toMatchObject({ before: ['Role audit role'], after: ['Lead'], pack_kind: 'role' })
    expect(events[2]?.detail).toMatchObject({ before: ['Lead'], after: [], via: 'ea' })
    expect(JSON.stringify(events)).not.toContain('Review every PR')
  })

  it('stays out of the access lists, which keep the reference packs', async () => {
    const task = await newTask('Role access')
    const catalog = (await send<AccessDefault[]>('GET', '/access')).data
    expect(catalog.some((item) => item.kind === 'pack' && item.name === 'Seti guide')).toBe(true)
    expect(catalog.some((item) => item.kind === 'pack' && item.id === leadId)).toBe(false)
    const turnOn = await send('PUT', `/tasks/${task.id}/access`, { kind: 'pack', id: leadId, enabled: true })
    expect(turnOn.status).toBe(404)
  })

  it('updates reused sessions on role assignment, removal and reference changes', async () => {
    const task = await newTask('Reused session')
    const initial = await livePacks(task.id)
    await setRole(task.id, leadId)
    const role = await livePacks(task.id, initial.stamp)
    expect(role.note).toContain(LEAD_TEXT)
    expect((await livePacks(task.id, role.stamp)).note).toBeNull()
    await setRole(task.id, null)
    const removed = await livePacks(task.id, role.stamp)
    expect(removed.note).toContain('No role or reference packs')
    const notes = await newPack('New notes', 'Verify on staging.', 'reference')
    await send('PUT', `/tasks/${task.id}/context-packs`, { pack_ids: [notes.id] })
    expect((await livePacks(task.id, removed.stamp)).note).toContain('Verify on staging.')
  })

  it('keeps the role and points to oversized references on a live update', async () => {
    const task = await newTask('Compact packs')
    const initial = await livePacks(task.id)
    const notes = await newPack('Large reference', 'Large body '.repeat(900), 'reference')
    await send('PUT', `/tasks/${task.id}/context-packs`, { pack_ids: [notes.id] })
    await setRole(task.id, leadId)
    const update = await livePacks(task.id, initial.stamp)
    expect(update.note).toContain(LEAD_TEXT)
    expect(update.note).toContain('Large reference')
    expect(update.note).toContain('task.md')
    expect(update.note).not.toContain('Large body')
  })

  it('stands after the guide and before reference packs, and restarts the session when it changes', async () => {
    const task = await newTask('Role prompt')
    const notes = await newPack('Role prompt notes', 'Ship on Fridays.', 'reference')
    const linked = (await send<ContextPackSummary[]>('GET', `/tasks/${task.id}/context-packs`)).data.map((p) => p.id)
    await send('PUT', `/tasks/${task.id}/context-packs`, { pack_ids: [...linked, notes.id] })
    expect(await appendOf(task.id)).not.toContain('## Your role')
    const key = await setupKey(await fresh(task.id))

    const own = await newPack('Role prompt role', 'Release lead: delegate the work.')
    await setRole(task.id, own.id)
    const append = await appendOf(task.id)
    const at = (text: string) => append.indexOf(text)
    expect(at(workspaceLine(agentPathsOnDisk(task.id).files))).toBe(0)
    expect(at(renderGuide({ mode: task.input_mode }).trim())).toBeGreaterThan(0)
    expect(append).toContain(
      '## Your role\nThe user gave you this standing role; it holds on every turn.\n\nRelease lead: delegate the work.',
    )
    expect(at('## Your role\n')).toBeGreaterThan(at('# Seti guide'))
    expect(at('## Context pack: Role prompt notes')).toBeGreaterThan(at('Release lead: delegate the work.'))
    expect(append).not.toContain('## Context pack: Role prompt role')
    const withRole = await setupKey(await fresh(task.id))
    expect(withRole).not.toBe(key)

    await send('PUT', `/context/packs/${own.id}`, { name: own.name, description: '', body: 'Watch CI.' })
    expect(await appendOf(task.id)).toContain('holds on every turn.\n\nWatch CI.')
    expect(await setupKey(await fresh(task.id))).not.toBe(withRole)
    await setRole(task.id, leadId)
    expect(await appendOf(task.id)).toContain(`holds on every turn.\n\n${LEAD_TEXT}`)
  })

  it('shows in members.md by name and first line and in its own task.md', async () => {
    const task = await newTask('Release lead')
    const peer = await newTask('Role peer')
    await openWorkspace(peer.id)
    await openWorkspace(task.id)
    const read = (id: string, rel: string) => fs.readFileSync(path.join(agentPathsOnDisk(id).files, rel), 'utf8')
    expect(read(task.id, 'task.md')).toContain('## Role\n')
    expect(read(task.id, 'task.md')).toMatch(/## Role\n\n.*\n.*\n\n- none\n/)

    const body = `# Lead the release | train ${'x'.repeat(120)}\n- Delegate implementation.`
    const own = await newPack('Train lead', body)
    await setRole(task.id, own.id)
    await vi.waitFor(() => {
      expect(read(task.id, 'task.md')).toContain('\n- Train lead: packs/train-lead.md\n')
    })
    const label = roleLabel('Train lead', body, 80)
    expect(label.startsWith('Train lead: Lead the release')).toBe(true)
    expect(label.endsWith('...')).toBe(true)
    await vi.waitFor(() => {
      expect(read(peer.id, 'members.md')).toContain(`| Release lead | ${label.replace('|', '\\|')} |`)
    })
    expect(read(peer.id, 'members.md')).toContain('| Role peer | - |')
    expect(read(peer.id, 'members.md')).toContain('| Agent | Status | Deafened | Muted | Task | Role | Working on |')
    expect(read(peer.id, 'members.md')).not.toContain('Delegate implementation')

    await setRole(task.id, leadId)
    await vi.waitFor(() => {
      expect(read(peer.id, 'members.md')).toContain(
        '| Release lead | Lead: you run a stream of work and delegate it; you are not its implementer. |',
      )
    })
  })
})
