import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { connectionCreateInput } from '@seti/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { asAgent } from '../access.js'
import { agentPaths } from '../agent-paths.js'
import {
  createConnection,
  deleteConnection,
  getConnection,
  setConnectionProfiles,
  setConnectionValue,
} from '../connections.js'
import { tasks } from '../db.js'
import { callSetiTool, setiToolSets } from '../seti-tools/server.js'
import * as slack from '../slack/web-thread.js'
import { threadFollows } from '../store/threads.js'
import { changeMod } from './actions.js'
import { modHost } from './bundled.js'
import { slackToolNames } from './native-slack.js'

const mod = 'native-slack'
const id = randomUUID()
const task = { id, title: 'Read Slack', seti_control: 'full' as const }
const args = { channel: 'C1234567890', ts: '1700000000.000100' }
const token = ['xoxp', 'test', 'only'].join('-')
await tasks.insert({ ...task, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
const agent = (await tasks.get(id)) ?? expect.fail()
const tool = async () => (await setiToolSets(agent)).full.find((entry) => entry.name === 'mod_native-slack_read')
const pair = `${id}/${args.channel}`

async function stamped(connection: string) {
  const slot = (await getConnection(connection)).slots.find((s) => s.slot === 'value')
  return `${pair}/${connection}/${slot?.updated_at ?? ''}`
}

async function setup(host = 'slack.com') {
  const connection = await createConnection(
    connectionCreateInput.parse({
      name: 'slack_read',
      kind: 'key',
      env: 'SLACK_THREAD_TOKEN',
      hosts: [host],
      header: { name: 'Authorization', template: 'Bearer {{value}}' },
      values: { value: token },
    }),
  )
  await changeMod(mod, { enabled: true, settings: { connection: connection.id, grants: await stamped(connection.id) } })
  return connection.id
}

afterEach(async () => {
  vi.restoreAllMocks()
  await changeMod(mod, { enabled: false, settings: { connection: '', grants: '', files: false, history: false } })
})

it('only the user can enable Slack thread reads and grant channels', async () => {
  expect(modHost.get(mod)?.manifest?.defaultEnabled).toBe(false)
  await expect(
    asAgent(task, async () => changeMod(mod, { enabled: true, settings: { grants: pair } })),
  ).rejects.toThrow(/Only the user/)
})

it('refuses a connection for another host', async () => {
  const connection = await setup('example.com')
  try {
    expect((await slackToolNames(id)).has('mod_native-slack_read')).toBe(false)
    expect(await tool()).toBeUndefined()
  } finally {
    await deleteConnection(connection)
  }
})

it('checks discovery, exact agent and channel grants, revocation during a read and connection deletion', async () => {
  const connection = await setup()
  const read = vi.spyOn(slack, 'readSlackThread').mockResolvedValue({ ...args, more: false, messages: [] })
  const entry = (await tool()) ?? expect.fail()
  expect(entry.input).not.toHaveProperty('task')
  expect((await callSetiTool(entry, id, { ...args, task: randomUUID() })).isError).toBe(true)
  expect((await callSetiTool(entry, id, { ...args, channel: 'C9876543210' })).isError).toBe(true)
  expect(read).not.toHaveBeenCalled()
  expect((await callSetiTool(entry, id, args)).content[0]?.text).toContain('"messages"')
  expect(read).toHaveBeenCalledWith(args, token, fetch, false)
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  read.mockImplementationOnce(async () => {
    await promise
    return { ...args, more: false, messages: [] }
  })
  const pending = callSetiTool(entry, id, args)
  try {
    await vi.waitFor(() => {
      expect(read).toHaveBeenCalledTimes(2)
    })
    await changeMod(mod, { settings: { grants: `${randomUUID()}/${args.channel}` } })
  } finally {
    resolve()
  }
  expect((await pending).isError).toBe(true)
  expect(await tool()).toBeUndefined()
  await changeMod(mod, { settings: { grants: await stamped(connection) } })
  await deleteConnection(connection)
  expect((await callSetiTool(entry, id, args)).isError).toBe(true)
  expect(read).toHaveBeenCalledTimes(2)
})

it('requires dedicated access and fresh grants after a token rotation', async () => {
  const connection = await setup()
  try {
    expect((await slackToolNames(id)).has('mod_native-slack_read')).toBe(true)
    await setConnectionProfiles(connection, ['default'])
    expect((await slackToolNames(id)).has('mod_native-slack_read')).toBe(false)
    await setConnectionProfiles(connection, [])
    const grants = await stamped(connection)
    await setConnectionValue(connection, 'value', `${token}2`)
    expect((await slackToolNames(id)).has('mod_native-slack_read')).toBe(false)
    await changeMod(mod, { settings: { grants } })
    expect((await slackToolNames(id)).has('mod_native-slack_read')).toBe(false)
    await changeMod(mod, { settings: { grants: await stamped(connection) } })
    expect((await slackToolNames(id)).has('mod_native-slack_read')).toBe(true)
  } finally {
    await deleteConnection(connection)
  }
})

it('requires separate file access, saves in the calling workspace and checks token rotation before publishing', async () => {
  const connection = await setup()
  const save = async () => {
    const { full, lean } = await setiToolSets(agent)
    const name = 'mod_native-slack_save'
    const saveEntry = full.find((entry) => entry.name === name)
    expect(lean.filter((entry) => entry.name === name)).toHaveLength(saveEntry ? 1 : 0)
    return saveEntry
  }
  const root = agentPaths(agent).files
  const folder = path.join(root, 'Downloads', 'Slack')
  const download = vi
    .spyOn(slack, 'downloadSlackFile')
    .mockResolvedValue({ name: '../../safe.txt', bytes: Buffer.from('data') })
  const input = { ...args, file: 'F1234567890' }
  try {
    fs.mkdirSync(root, { recursive: true })
    expect(await save()).toBeUndefined()
    await changeMod(mod, { settings: { files: true } })
    const entry = (await save()) ?? expect.fail()
    expect(entry.input).not.toHaveProperty('task')
    expect((await callSetiTool(entry, id, { ...input, channel: 'C9876543210' })).isError).toBe(true)
    expect((await callSetiTool(entry, id, { ...input, file: 'https://example.com' })).isError).toBe(true)
    expect(download).not.toHaveBeenCalled()
    expect((await callSetiTool(entry, id, input)).content[0]?.text).toContain('Downloads/Slack/safe.txt')
    expect(fs.readFileSync(path.join(folder, 'safe.txt'), 'utf8')).toBe('data')
    await changeMod(mod, { settings: { files: false } })
    expect(await save()).toBeUndefined()
    expect((await callSetiTool(entry, id, input)).isError).toBe(true)
    expect(download).toHaveBeenCalledTimes(1)
    await changeMod(mod, { settings: { files: true } })
    let release!: () => void
    const pause = new Promise<void>((done) => {
      release = done
    })
    download.mockImplementationOnce(async () => {
      await pause
      return { name: 'other.txt', bytes: Buffer.from('test') }
    })
    const pending = callSetiTool(entry, id, input)
    try {
      await vi.waitFor(() => {
        expect(download).toHaveBeenCalledTimes(2)
      })
      await setConnectionValue(connection, 'value', `${token}2`)
      await changeMod(mod, { settings: { grants: await stamped(connection) } })
    } finally {
      release()
    }
    expect((await pending).isError).toBe(true)
    expect(fs.readdirSync(folder)).toEqual(['safe.txt'])
  } finally {
    await deleteConnection(connection)
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it('lists only granted channels and active matching follows without touching delivery state', async () => {
  const connection = await setup()
  const at = new Date().toISOString()
  const other = 'C9876543210'
  try {
    for (const container of [args.channel, other]) {
      await threadFollows.add(
        id,
        { service: 'slack', space: 'example', container, thread: args.ts, since: args.ts, url: null, every: false },
        'kept',
        at,
      )
    }
    const before = await threadFollows.forTask(id)
    const list =
      (await setiToolSets(agent)).full.find((entry) => entry.name === 'mod_native-slack_channels') ?? expect.fail()
    const result = await callSetiTool(list, id, {})
    expect(result.content[0]?.text).toContain(args.ts)
    expect(result.content[0]?.text).toContain(args.channel)
    expect(result.content[0]?.text).not.toContain(other)
    expect(await threadFollows.forTask(id)).toEqual(before)
    await changeMod(mod, { settings: { grants: '' } })
    expect((await callSetiTool(list, id, {})).isError).toBe(true)
  } finally {
    await deleteConnection(connection)
  }
})

it('requires opt-in and a matching channel before every history call', async () => {
  const connection = await setup()
  const historyTool = async () =>
    (await setiToolSets(agent)).full.find((entry) => entry.name === 'mod_native-slack_history')
  const history = vi
    .spyOn(slack, 'readSlackHistory')
    .mockResolvedValue({ channel: args.channel, messages: [], before: null })
  try {
    expect(await historyTool()).toBeUndefined()
    await changeMod(mod, { settings: { history: true } })
    const entry = (await historyTool()) ?? expect.fail()
    expect((await callSetiTool(entry, id, { channel: 'C9876543210' })).isError).toBe(true)
    expect((await callSetiTool(entry, id, { ...args })).isError).toBe(true)
    expect(history).not.toHaveBeenCalled()
    const target = { channel: args.channel, before: args.ts }
    expect((await callSetiTool(entry, id, target)).content[0]?.text).toContain('"messages"')
    expect(history).toHaveBeenCalledWith(target, token)
    await changeMod(mod, { settings: { history: false } })
    expect((await callSetiTool(entry, id, target)).isError).toBe(true)
    expect(history).toHaveBeenCalledTimes(1)
  } finally {
    await deleteConnection(connection)
  }
})
