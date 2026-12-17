import type { AgentDesk, Desk, DeskDefinitionInput } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { createApp } from '../app.js'
import { sql, tasks } from '../db.js'
import { setiToolNamed } from '../seti-tools/catalog.js'
import { callSetiTool } from '../seti-tools/server.js'
import { auditEvents } from '../store/audit.js'
import { userApi } from '../test-api.js'
import { EA_AUTH, USER_AUTH } from '../test-auth.js'

const app = createApp()
const { sendRaw } = userApi(app, { headers: {} })
const BASE = { host: '127.0.0.1:3006', origin: 'http://127.0.0.1:3006' }
const USER = { ...BASE, ...USER_AUTH }
const EA = { ...BASE, ...EA_AUTH }

const TASK = 'desk-task'
const FULL = 'desk-full'
const SELF = 'desk-self'
for (const [id, level] of [
  [TASK, 'self'],
  [FULL, 'full'],
  [SELF, 'self'],
] as const) {
  await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [], seti_control: level })
}

const DEFINITION: DeskDefinitionInput = {
  intro: 'Your first weeks, one step at a time.',
  brief: 'Help new joiners through their first two weeks.\nAnswer from the onboarding folder only.',
  fields: [
    { id: 'start_date', label: 'Start date', kind: 'date' },
    { id: 'team', label: 'Team', kind: 'choice', options: ['Platform', 'Payments'] },
    { id: 'question', label: 'Your question', kind: 'long_text', max_length: 500 },
  ],
  actions: [
    { id: 'start', label: 'Start onboarding', icon: 'rocket', fields: ['start_date', 'team'] },
    { id: 'ask', label: 'Ask a question', icon: 'question', hint: 'Ask anything', fields: ['question'] },
    { id: 'checklist', label: 'My checklist', icon: 'checklist' },
  ],
}

async function data<T>(res: Response): Promise<T> {
  expect(res.status, await res.clone().text()).toBe(200)
  return ((await res.json()) as { data: T }).data
}

const detail = async (res: Response) => ((await res.json()) as { error: { detail: string } }).error.detail

const read = async (task = TASK) => data<AgentDesk>(await sendRaw('GET', `/tasks/${task}/desk`, undefined, USER))
const save = async (definition: unknown, revision: number | null, headers = USER, task = TASK) =>
  sendRaw('PUT', `/tasks/${task}/desk`, { definition, revision }, headers)
const remove = async (headers = USER, task = TASK) => sendRaw('DELETE', `/tasks/${task}/desk`, undefined, headers)

describe('an agent desk', () => {
  it('starts with none, then saves revisions and refuses a save over a stale one', async () => {
    expect(await read()).toEqual({ desk: null, unreadable: null, enabled: false })
    const first = await data<Desk>(await save(DEFINITION, null))
    expect(first).toMatchObject({ revision: 1, updated_by: { by: 'user' } })
    expect(first.definition.actions[2]).toEqual({
      id: 'checklist',
      label: 'My checklist',
      icon: 'checklist',
      hint: '',
      fields: [],
    })
    expect(first.definition.fields[0]).toMatchObject({ required: true })
    const second = await data<Desk>(await save({ ...DEFINITION, intro: 'Welcome.' }, 1))
    expect(second).toMatchObject({ revision: 2, definition: { intro: 'Welcome.' } })
    const stale = await save(DEFINITION, 1)
    expect(stale.status).toBe(409)
    expect(await detail(stale)).toContain('revision 2')
    expect((await save(DEFINITION, null)).status).toBe(409)
    expect(await auditEvents.latest('task.desk_saved')).toMatchObject({
      subject_id: TASK,
      detail: { revision: 2, actions: 'start, ask, checklist', fields: 'start_date, team, question' },
    })
  })

  it('refuses a definition that does not hold together', async () => {
    const current = (await read()).desk?.revision ?? null
    const cases: [unknown, string][] = [
      [{ ...DEFINITION, actions: [] }, 'actions'],
      [{ ...DEFINITION, actions: [{ id: 'x', label: 'X', icon: 'rocket', fields: ['nope'] }] }, 'No field nope'],
      [{ ...DEFINITION, fields: [{ id: 'team', label: 'Team', kind: 'choice', options: ['One'] }] }, '2 or more'],
      [{ ...DEFINITION, fields: [{ id: 'n', label: 'N', kind: 'number', options: ['a', 'b'] }] }, 'Only a choice'],
      [{ ...DEFINITION, fields: [{ id: 's', label: 'S', kind: 'short_text', max_length: 900 }] }, 'short text up to'],
      [{ ...DEFINITION, intro: 'Hidden\u202Etext' }, 'invisible'],
      [{ ...DEFINITION, fields: [{ id: 'Bad Id', label: 'B', kind: 'date' }] }, 'lowercase'],
      [
        {
          ...DEFINITION,
          actions: [
            { id: 'a', label: 'A', icon: 'rocket' },
            { id: 'a', label: 'B', icon: 'star' },
          ],
        },
        'own id',
      ],
    ]
    for (const [definition, words] of cases) {
      const res = await save(definition, current)
      expect(res.status).toBe(400)
      expect(await res.text()).toContain(words)
    }
    expect((await read()).desk?.revision).toBe(current)
  })

  it('lets the EA save and remove, audited as the EA', async () => {
    const revision = (await read()).desk?.revision ?? null
    expect(await data<Desk>(await save(DEFINITION, revision, EA))).toMatchObject({ updated_by: { by: 'ea' } })
    expect(await auditEvents.latest('task.desk_saved')).toMatchObject({ detail: { via: 'ea' } })
    expect((await read()).desk?.updated_by).toEqual({ by: 'ea' })
    expect((await remove(EA)).status).toBe(204)
    expect(await auditEvents.latest('task.desk_removed')).toMatchObject({ subject_id: TASK, detail: { via: 'ea' } })
    expect(await read()).toEqual({ desk: null, unreadable: null, enabled: false })
    expect((await remove()).status).toBe(404)
  })

  it('reads a stored desk that no longer fits as unreadable, which a save over its revision replaces', async () => {
    await data(await save(DEFINITION, null))
    await sql`UPDATE task_desk SET definition = ${'{"actions": [], "fields": [], "old": true}'}::text::jsonb
      WHERE task_id = ${TASK}`
    const broken = await read()
    expect(broken.desk).toBeNull()
    expect(broken.unreadable).toMatchObject({ revision: 1 })
    expect(broken.unreadable?.reason).toContain('edit it and save it again')
    const looked = await callSetiTool(setiToolNamed('set_agent_role'), FULL, { task: TASK })
    expect(looked.content[0]?.text).toContain('no longer fits this version of Seti')
    expect(await data<Desk>(await save(DEFINITION, 1))).toMatchObject({ revision: 2 })
    expect((await remove()).status).toBe(204)
  })
})

describe('desks through set_agent_role', () => {
  const tool = setiToolNamed('set_agent_role')

  it('lets an agent at Full save and read another agent desk, never its own', async () => {
    const saved = await callSetiTool(tool, FULL, { task: TASK, desk: DEFINITION })
    expect(saved.content[0]?.text).toContain('Saved revision 1 of the desk of desk-task')
    expect((await read()).desk?.updated_by).toEqual({ by: 'agent', agent_id: FULL, title: FULL })
    expect(await auditEvents.latest('task.desk_saved')).toMatchObject({ actor: 'agent', subject_id: TASK })
    const listed = await callSetiTool(tool, FULL, { task: TASK })
    expect(listed.content[0]?.text).toContain('has 3 actions and 3 fields')
    const own = await callSetiTool(tool, FULL, { task: FULL, desk: DEFINITION })
    expect(own).toMatchObject({ isError: true })
    expect(own.content[0]?.text).toContain('cannot change its own desk')
    expect((await read(FULL)).desk).toBeNull()
    const both = await callSetiTool(tool, FULL, { task: TASK, clear: true, remove_desk: true })
    expect(both.content[0]?.text).toContain('at most one')
    const removed = await callSetiTool(tool, FULL, { task: TASK, remove_desk: true })
    expect(removed.content[0]?.text).toContain('Removed the desk')
  })

  it('refuses an agent at Self, which may still read its own', async () => {
    const own = await callSetiTool(tool, SELF, { desk: DEFINITION })
    expect(own).toMatchObject({ isError: true })
    expect((await read(SELF)).desk).toBeNull()
    const looked = await callSetiTool(tool, SELF, {})
    expect(looked.content[0]?.text).toContain('It has no desk.')
  })
})
