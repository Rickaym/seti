import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Question, Task } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { agentPathsOnDisk } from './agent-paths.js'
import { createApp } from './app.js'
import { createConnectionPlaceholder, setConnectionValue } from './connections.js'
import { sql, tasks } from './db.js'
import { placeKeyRequest } from './key-requests.js'
import { supplySecret } from './secret-questions.js'
import { secret } from './secrets.js'
import { ASK_TOOLS } from './seti-tools/requests.js'
import { callSetiTool } from './seti-tools/server.js'
import { auditEvents } from './store/audit.js'
import { connectionRows } from './store/connections.js'
import { profiles } from './store/credentials.js'
import { questions } from './store/questions.js'
import { userApi } from './test-api.js'
import { EA_AUTH, USER_AUTH } from './test-auth.js'

vi.mock('./aws-access.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  sandboxed: async (task: Task) => Promise.resolve(task.id.startsWith('sandboxed-')),
}))
vi.mock('./live-connections.js', () => ({ connectionsNow: async () => Promise.resolve(true) }))

const app = createApp()
const { sendRaw } = userApi(app)
const askSecretTool = ASK_TOOLS.find((each) => each.name === 'ask_secret')
const fixtureValue = () => ['fixture', 'value', randomUUID()].join('-')
const HOSTS = ['api.rename.example.com']
const fresh = (prefix: string) => `${prefix}_${randomUUID().slice(0, 8).toUpperCase()}`

/** An agent on a credential of its own; sandboxed unless the prefix says otherwise. */
async function newAgent(prefix = 'sandboxed'): Promise<Task> {
  const id = `${prefix}-${randomUUID()}`
  await tasks.insert({ id, title: `Asker ${id.slice(-8)}`, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
  const profile = (await profiles.create(`Own ${id.slice(-8)}`)).id
  await sql`UPDATE task SET profile_id = ${profile} WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('task was not stored')
  }
  return task
}

const call = async (task: Task, input: object) => {
  if (askSecretTool === undefined) {
    throw new Error('no ask_secret tool')
  }
  const result = await callSetiTool(askSecretTool, task.id, { purpose: 'For the tests', hosts: HOSTS, ...input })
  return result.content.map((block) => block.text).join('')
}

async function supply(id: string, body: object, auth: Record<string, string> = USER_AUTH) {
  const res = await sendRaw('POST', `/questions/${id}/secret`, body, auth)
  return { status: res.status, json: (await res.json()) as { error?: { detail: string } } }
}

/** The agent's open secret question once it is recorded. */
async function openQuestion(taskId: string): Promise<Question> {
  return vi.waitFor(
    async () => {
      const res = await sendRaw('GET', `/questions?task_id=${taskId}`, undefined, USER_AUTH)
      const [open] = ((await res.json()) as { data: Question[] }).data
      if (open?.kind !== 'secret') {
        throw new Error('no secret question yet')
      }
      return open
    },
    { interval: 10 },
  )
}

/** Every row Seti stored about the agent and every audit event, as one string. */
async function storedText(taskId: string): Promise<string> {
  const asked = await sql`SELECT * FROM question WHERE task_id = ${taskId}`
  const audited = await sql`SELECT summary, detail FROM audit_event`
  return JSON.stringify([asked, audited])
}

const ownEnvs = async (task: Task) => (await connectionRows.ofProfile(task.profile_id)).map((row) => row.env)

describe('a secret saved under the name the user chose', () => {
  it('seals it under the new name in the asking credential and tells the agent that name', async () => {
    const task = await newAgent()
    const [asked, saved] = [fresh('ASKED'), fresh('SAVED')]
    const answer = call(task, { name: asked })
    const question = await openQuestion(task.id)
    const value = fixtureValue()
    expect((await supply(question.id, { value, name: saved })).status).toBe(200)
    const text = await answer
    expect(text).toMatch(new RegExp(`^The user named it ${saved} instead of ${asked}, so use ${saved} from now on`))
    expect(text).toContain(`stored ${saved} in Seti's secret store for ${HOSTS.join(', ')}`)
    expect(text).toContain(`Your bash commands have $${saved} from now on`)
    expect(text).not.toContain(value)
    const row = (await connectionRows.list()).find((entry) => entry.env === saved)
    expect(row?.hosts).toEqual(HOSTS)
    expect(row?.slots.value === undefined ? null : await secret(row.slots.value)).toBe(value)
    expect(await ownEnvs(task)).toEqual([saved])
    expect((await connectionRows.list()).some((entry) => entry.env === asked)).toBe(false)
    await auditEvents.settled()
    expect((await auditEvents.latest('task.question_answered'))?.detail).toMatchObject({
      name: saved,
      asked_name: asked,
      supplied: true,
    })
    expect((await auditEvents.latest('system.secret_set'))?.detail).toMatchObject({ asked_by: task.id })
    expect(await storedText(task.id)).not.toContain(value)
  })

  it('refuses a name a connection already uses, in any credential, and stores nothing', async () => {
    const task = await newAgent()
    const other = await newAgent()
    const [asked, taken, elsewhere] = [fresh('ASKED'), fresh('TAKEN'), fresh('OTHERS')]
    const empty = await createConnectionPlaceholder(
      { name: taken.toLowerCase(), env: taken, hosts: HOSTS, adds_header: false, body: false },
      'user',
    )
    await placeKeyRequest(other, { kind: 'api_key', env: elsewhere, hosts: HOSTS }, fixtureValue())
    const answer = call(task, { name: asked })
    const question = await openQuestion(task.id)
    const value = fixtureValue()
    for (const name of [taken, elsewhere]) {
      const refused = await supply(question.id, { value, name })
      expect(refused.status, name).toBe(409)
      expect(refused.json.error?.detail).toMatch(new RegExp(`already uses ${name}; pick another name$`))
    }
    expect((await connectionRows.get(empty.id))?.slots.value).toBeUndefined()
    expect(await ownEnvs(task)).toEqual([])
    expect((await openQuestion(task.id)).status).toBe('open')
    expect(await storedText(task.id)).not.toContain(value)
    expect((await supply(question.id, { value })).status).toBe(200)
    expect(await answer).toMatch(new RegExp(`^The user stored ${asked} in`))
  })

  it('refuses a name the variable rules refuse, and any name on an ask for a new value', async () => {
    const task = await newAgent()
    const asked = fresh('ASKED')
    const answer = call(task, { name: asked })
    const question = await openQuestion(task.id)
    for (const name of ['lower_case', 'GH_TOKEN', 'GITHUB_TOKEN', 'SETI_KEY', 'HOME', '../ETC', 'X']) {
      expect((await supply(question.id, { value: fixtureValue(), name })).status, name).toBe(400)
    }
    expect(await ownEnvs(task)).toEqual([])
    expect((await supply(question.id, { value: fixtureValue(), name: asked })).status).toBe(200)
    await answer
    const again = call(task, { name: asked, reason: 'The service answers 401 with this key' })
    const ask = await openQuestion(task.id)
    const renamed = await supply(ask.id, { value: fixtureValue(), name: fresh('OTHER') })
    expect(renamed.status).toBe(409)
    expect(renamed.json.error?.detail).toBe(`A new value keeps the name ${asked}`)
    expect(await ownEnvs(task)).toEqual([asked])
    expect((await supply(ask.id, { value: fixtureValue() })).status).toBe(200)
    expect(await again).toContain(`saved a new value of ${asked}`)
  })

  it('takes a name only from the user', async () => {
    const task = await newAgent()
    const answer = call(task, { name: fresh('ASKED') })
    const question = await openQuestion(task.id)
    const [value, name] = [fixtureValue(), fresh('SAVED')]
    expect((await supply(question.id, { value, name }, EA_AUTH)).status).toBe(403)
    await expect(asAgent(task, async () => supplySecret(question.id, value, name))).rejects.toThrow(
      'Agents cannot answer a secret question',
    )
    expect(await ownEnvs(task)).toEqual([])
    expect((await supply(question.id, { value, name })).status).toBe(200)
    expect(await answer).toContain(`use ${name} from now on`)
  })
})

describe('a renamed secret for an unsandboxed agent', () => {
  it('writes the file under the new name and refuses a name the agent already has', async () => {
    const task = await newAgent('plain')
    const [asked, saved, held] = [fresh('ASKED'), fresh('SAVED'), fresh('HELD')]
    const first = call(task, { name: held, hosts: [] })
    expect((await supply((await openQuestion(task.id)).id, { value: fixtureValue() })).status).toBe(200)
    await first
    const answer = call(task, { name: asked, hosts: [] })
    const question = await openQuestion(task.id)
    const value = fixtureValue()
    const refused = await supply(question.id, { value, name: held })
    expect(refused.status).toBe(409)
    expect(refused.json.error?.detail).toBe(`The agent already has a secret named ${held}; pick another name`)
    expect((await supply(question.id, { value, name: saved })).status).toBe(200)
    const text = await answer
    const dir = agentPathsOnDisk(task.id).secrets
    expect(text).toContain(`The value of ${saved} is in ${path.join(dir, saved)}.`)
    expect(fs.readFileSync(path.join(dir, saved), 'utf8')).toBe(value)
    expect(fs.existsSync(path.join(dir, asked))).toBe(false)
    expect(fs.readFileSync(path.join(dir, held), 'utf8')).not.toBe(value)
    expect(await storedText(task.id)).not.toContain(value)
  })
})

describe('races on a renamed secret', () => {
  it('refuses a variable another connection took after the lookup, as the database decides', async () => {
    const task = await newAgent()
    const [asked, raced, racedValue] = [fresh('ASKED'), fresh('RACED'), fixtureValue()]
    const holder = await createConnectionPlaceholder(
      { name: `held-${raced.toLowerCase()}`, env: raced, hosts: HOSTS, adds_header: false, body: false },
      'user',
    )
    await setConnectionValue(holder.id, 'value', racedValue)
    const answer = call(task, { name: asked })
    const question = await openQuestion(task.id)
    const [list, envTaken] = [connectionRows.list.bind(connectionRows), connectionRows.envTaken.bind(connectionRows)]
    let hidden = true
    const listed = vi
      .spyOn(connectionRows, 'list')
      .mockImplementation(async () => (await list()).filter((row) => row.env !== raced))
    const taken = vi.spyOn(connectionRows, 'envTaken').mockImplementation(async (env, except) => {
      const seen = env === raced && hidden
      hidden = hidden && !seen
      return seen ? null : envTaken(env, except)
    })
    const value = fixtureValue()
    const refused = await supply(question.id, { value, name: raced })
    listed.mockRestore()
    taken.mockRestore()
    expect(hidden).toBe(false)
    expect(refused.status).toBe(409)
    expect(refused.json.error?.detail).toBe(`The connection ${holder.name} already uses ${raced}; pick another name`)
    const row = await connectionRows.get(holder.id)
    expect(row?.slots.value === undefined ? null : await secret(row.slots.value)).toBe(racedValue)
    expect(await connectionRows.profilesOf(holder.id)).toEqual([])
    expect(await ownEnvs(task)).toEqual([])
    expect(await storedText(task.id)).not.toContain(value)
    expect((await supply(question.id, { value })).status).toBe(200)
    await answer
  })

  it('refuses a file another save made after the check, and never follows a link there', async () => {
    const task = await newAgent('plain')
    const [asked, raced] = [fresh('ASKED'), fresh('RACED')]
    const answer = call(task, { name: asked, hosts: [] })
    const question = await openQuestion(task.id)
    const dir = agentPathsOnDisk(task.id).secrets
    const target = path.join(dir, raced)
    const outside = path.join(path.dirname(dir), `outside-${raced}`)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(outside, 'kept')
    const exists = fs.existsSync.bind(fs)
    const probe = path.join(agentPathsOnDisk(task.id).files, '.git')
    const planted = vi.spyOn(fs, 'existsSync').mockImplementation((file) => {
      if (file === probe && fs.lstatSync(target, { throwIfNoEntry: false }) === undefined) {
        fs.symlinkSync(outside, target)
      }
      return exists(file)
    })
    const value = fixtureValue()
    const refused = await supply(question.id, { value, name: raced })
    planted.mockRestore()
    expect(refused.status).toBe(409)
    expect(refused.json.error?.detail).toBe(`The agent already has a secret named ${raced}; pick another name`)
    expect(fs.readFileSync(outside, 'utf8')).toBe('kept')
    expect(fs.lstatSync(target).isSymbolicLink()).toBe(true)
    expect(fs.readdirSync(dir).filter((entry) => entry.endsWith('.tmp'))).toEqual([])
    expect(await storedText(task.id)).not.toContain(value)
    expect((await supply(question.id, { value })).status).toBe(200)
    await answer
  })

  for (const prefix of ['sandboxed', 'plain']) {
    it(`stores only the first of two answers to one question (${prefix})`, async () => {
      const task = await newAgent(prefix)
      const answer = call(task, { name: fresh('ASKED'), ...(prefix === 'plain' ? { hosts: [] } : {}) })
      const question = await openQuestion(task.id)
      await vi.waitFor(async () => {
        expect((await tasks.get(task.id))?.blocked).not.toBeNull()
      })
      let release = () => undefined
      const gate = new Promise<undefined>((resolve) => {
        release = () => {
          resolve(undefined)
        }
      })
      const settle = questions.supplied.bind(questions)
      const held = vi.spyOn(questions, 'supplied').mockImplementationOnce(async (id) => {
        await gate
        return settle(id)
      })
      const [first, second, secondValue] = [fresh('FIRST'), fresh('SECOND'), fixtureValue()]
      const saving = supplySecret(question.id, fixtureValue(), first)
      try {
        await vi.waitFor(() => {
          expect(held).toHaveBeenCalledOnce()
        })
        await expect(supplySecret(question.id, secondValue, second)).rejects.toThrow(
          'Another answer to this question is being saved',
        )
      } finally {
        release()
        await saving
        held.mockRestore()
      }
      expect(await answer).toContain(`use ${first} from now on`)
      const dir = agentPathsOnDisk(task.id).secrets
      expect(fs.existsSync(path.join(dir, second))).toBe(false)
      expect((await connectionRows.list()).some((row) => row.env === second)).toBe(false)
      expect(await ownEnvs(task)).toEqual(prefix === 'plain' ? [] : [first])
      expect(await storedText(task.id)).not.toContain(secondValue)
    })
  }
})
