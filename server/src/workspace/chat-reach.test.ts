import fs from 'node:fs'
import path from 'node:path'
import type { SetiControlLevel, TeamMessage } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { removeTaskFiles } from '../archive-files.js'
import { messages, tasks } from '../db.js'
import { endSession } from '../runner.js'
import { auditEvents } from '../store/audit.js'
import { teamDeliveries, teamMessages, USER_READER } from '../store/team.js'
import { authorLabel } from '../team-author.js'
import { ensureMember } from '../team.js'
import { workspaceDir } from './dir.js'
import { openWorkspace } from './engine.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-chat-reach-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

const sdk = await vi.hoisted(async () => {
  const { FakeSdk, fakeAssistant, fakeResult } = await import('../fake-sdk.js')
  const fake = new FakeSdk(function* () {
    yield fakeAssistant('Read it')
    yield fakeResult()
  })
  return { fake }
})

vi.mock('@anthropic-ai/claude-agent-sdk', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  query: sdk.fake.query,
}))

createApp()

const AGENTS: readonly { id: string; title: string; level: SetiControlLevel }[] = [
  { id: 'reach-off', title: 'Quiet helper', level: 'off' },
  { id: 'reach-self', title: 'Docs writer', level: 'self' },
  { id: 'reach-peer', title: 'Unrelated peer', level: 'self' },
]

for (const { id, title, level } of AGENTS) {
  await tasks.insert({ id, title, repo_id: null, cwd: scratch, worktree: false, pr_urls: [], seti_control: level })
  await ensureMember({ id, title })
}

afterAll(async () => {
  for (const { id } of AGENTS) {
    await endSession(id)
    const task = await tasks.get(id)
    if (task) {
      await removeTaskFiles(task)
    }
  }
  fs.rmSync(scratch, { recursive: true, force: true })
})

const handleOf = async (id: string) => (await ensureMember({ id, title: id })).handle

/** Appends to the agent's chat.md as its file tools would, and waits for Seti to post it. */
async function append(from: string, text: string): Promise<TeamMessage> {
  await openWorkspace(from)
  const before = (await teamMessages.list(USER_READER, 1)).at(0)?.id ?? 0
  fs.appendFileSync(path.join(workspaceDir(from), 'chat.md'), `\n${text}\n`)
  return vi.waitFor(
    async () => {
      const last = (await teamMessages.list(USER_READER, 1)).at(0)
      if (last === undefined || last.id === before) {
        throw new Error('not posted yet')
      }
      return last
    },
    { timeout: 10_000, interval: 100 },
  )
}

async function auditedBy(kind: 'team.direct_posted' | 'team.message_posted', taskId: string) {
  const page = await auditEvents.page({ kind, limit: 20 })
  return page.events.filter((event) => event.subject_id === taskId && event.actor === 'agent')
}

async function teamInputs(taskId: string, messageId: number) {
  return (await messages.page(taskId, 200)).messages.flatMap((row) =>
    row.kind === 'input' && row.payload.source === 'team' && row.payload.message_id === messageId ? [row.payload] : [],
  )
}

describe('the group chat by chat.md, below Seti control Full', () => {
  it('lets an agent at Off send a direct message to any agent, audited and marked as from it', async () => {
    const peer = await handleOf('reach-peer')
    const message = await append('reach-off', `direct @${peer}\nCould you look at the flaky test?`)
    expect(message).toMatchObject({ author_task_id: 'reach-off', to_task_id: 'reach-peer' })
    expect(await auditedBy('team.direct_posted', 'reach-off')).toHaveLength(1)
    const [delivery] = await teamDeliveries.forMessages([message.id])
    expect(delivery?.mode).not.toBe('skipped')
    expect(await teamInputs('reach-peer', message.id)).toEqual([
      expect.objectContaining({ kind: 'direct', subject: authorLabel(message) }),
    ])
  })

  it('lets an agent at Self post publicly and mention any agent, audited and marked as from it', async () => {
    const peer = await handleOf('reach-peer')
    const message = await append('reach-self', `public\n@${peer} the guide moved to docs/setup.md`)
    expect(message.author_task_id).toBe('reach-self')
    expect(message.to_task_id).toBeNull()
    expect(message.mentions).toContainEqual({ handle: peer, task_id: 'reach-peer' })
    expect(await auditedBy('team.message_posted', 'reach-self')).toHaveLength(1)
    expect(await teamInputs('reach-peer', message.id)).toEqual([
      expect.objectContaining({ kind: 'mention', subject: authorLabel(message) }),
    ])
  })
})
