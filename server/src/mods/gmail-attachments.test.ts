import { randomUUID } from 'node:crypto'
import type { RuntimeEvent } from '@seti/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { asAgent } from '../access.js'
import { tasks } from '../db.js'
import * as download from '../gmail/download.js'
import { forgetGmailReads, noteGmailReads } from '../gmail/reads.js'
import { MESSAGE_ID } from '../gmail/test-google.js'
import * as host from '../mcp-borrowed.js'
import { callSetiTool, setiToolSets } from '../seti-tools/server.js'
import { taskMcpChoices } from '../store/mcp.js'
import { changeMod } from './actions.js'
import { modHost } from './bundled.js'

const mod = 'gmail-attachments'
const server = 'work'
const taskId = randomUUID()
const task = { id: taskId, title: 'Test mail', seti_control: 'full' as const }
const args = { server, message: MESSAGE_ID }
await tasks.insert({ ...task, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
afterEach(async () => {
  vi.restoreAllMocks()
  forgetGmailReads(taskId)
  await taskMcpChoices.set(taskId, {})
  await changeMod(mod, { enabled: false })
})

it('only the user can enable Gmail attachments', async () => {
  expect(modHost.get(mod)?.manifest?.defaultEnabled).toBe(false)
  await expect(asAgent(task, async () => changeMod(mod, { enabled: true }))).rejects.toThrow(/Only the user/)
})

it('checks discovery, caller, current turn, explicit server access and revocation', async () => {
  vi.spyOn(host, 'readHostConfig').mockReturnValue({
    mcpServers: { work: { type: 'http', url: 'https://gmailmcp.googleapis.com/mcp/v1' } },
  })
  const list = vi.spyOn(download, 'listGmailAttachments').mockResolvedValue([])
  await changeMod(mod, { enabled: true })
  const agent = (await tasks.get(taskId)) ?? expect.fail()
  const name = 'mod_gmail-attachments_list'
  expect((await setiToolSets(agent)).full.map((tool) => tool.name)).not.toContain(name)
  await taskMcpChoices.set(taskId, { work: true })
  const tools = await setiToolSets(agent)
  const entry = tools.full.find((tool) => tool.name === name) ?? expect.fail()
  expect(tools.lean.map((tool) => tool.name)).toContain(name)
  expect(entry.input).not.toHaveProperty('task')
  expect((await callSetiTool(entry, taskId, args)).isError).toBe(true)
  expect(list).not.toHaveBeenCalled()
  noteGmailReads(taskId, [
    {
      type: 'tool.started',
      call: {
        callId: 'a',
        kind: 'mcp',
        name: 'mcp__work__get_message',
        input: {},
        mcp: { server, tool: 'get_message' },
      },
    },
    {
      type: 'tool.ended',
      callId: 'a',
      status: 'ok',
      result: { text: JSON.stringify({ id: MESSAGE_ID, subject: 'Test' }), images: 0 },
    },
  ] as RuntimeEvent[])
  expect((await callSetiTool(entry, taskId, { ...args, task: 'someone' })).isError).toBe(true)
  let release: () => void = () => undefined
  const pause = new Promise<void>((resolve) => {
    release = resolve
  })
  list.mockImplementationOnce(async () => {
    await pause
    return []
  })
  const pending = callSetiTool(entry, taskId, args)
  try {
    await vi.waitFor(() => {
      expect(list).toHaveBeenCalledTimes(1)
    })
    expect((await callSetiTool(entry, taskId, args)).content[0]?.text).toContain('busy')
  } finally {
    release()
  }
  expect((await pending).content[0]?.text).toContain('"files"')
  expect(list).toHaveBeenCalledTimes(1)
  await taskMcpChoices.set(taskId, { work: false })
  expect((await callSetiTool(entry, taskId, args)).isError).toBe(true)
  expect(list).toHaveBeenCalledTimes(1)
})
