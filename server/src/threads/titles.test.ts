import { projectClaude, type ClaudeMessage, type ListedThread } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { sql } from '../db.js'
import { noteGmailReads } from '../gmail/reads.js'
import { inputPreface } from '../input-preface.js'
import { cache } from '../redis.js'
import { auditEvents } from '../store/audit.js'
import { taskInputs } from '../store/inputs.js'
import { readMailReplies, type GmailSession } from './gmail-reader.js'
import { addFollow, listFollows } from './keep.js'
import { expireThreads, REPLY_SETTLE_MS, routeDueReplies } from './route.js'
import { stopFollowing } from './stop.js'
import { gmailId, gmailMessage, gmailThread } from './test-gmail-kit.js'
import { api, data, quietTask } from './test-slack-kit.js'
import { agentMessages } from './test-whatsapp-kit.js'
import { gmailTitles, mailTitle, plainTitle } from './titles.js'

vi.mock(import('../mcp-identity.js'), async (original) => ({
  ...(await original()),
  messagingService: async (server: string) => Promise.resolve(server === 'gmail' ? 'gmail' : null),
}))

const sent = (id: string, thread: string) => JSON.stringify({ id, threadId: thread })

const titles = async (task: string) => (await listFollows(task)).map((follow) => follow.title)

/** A Gmail server whose every thread holds one reply with this subject. */
const fakeGmail = (subject: string) => async (): Promise<GmailSession> =>
  Promise.resolve({ thread: async (id: string) => Promise.resolve(gmailThread(id, [gmailMessage({ subject })])) })

const turnMail = async (on: boolean) => data(await api('PUT', '/channels/mail-replies', { on }))

/** The agent read a thread this turn, through the gmail server, and saw its subject. */
function readThread(task: string, thread: string, subject: string): void {
  const id = `read-${thread}`
  const use = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id, name: 'mcp__gmail__get_thread', input: { threadId: thread } }] },
  }
  const answer = JSON.stringify(gmailThread(thread, [gmailMessage({ threadId: thread, subject })]))
  const done = {
    type: 'user',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content: answer }] },
  }
  noteGmailReads(task, projectClaude(use as unknown as ClaudeMessage))
  noteGmailReads(task, projectClaude(done as unknown as ClaudeMessage))
}

describe('a title from outside text', () => {
  it('drops reply marks, hidden characters and line breaks, redacts secrets and caps the length', () => {
    expect(mailTitle('Re: RE: Fwd: Offsite venue')).toBe('Offsite venue')
    expect(mailTitle('AW: WG: Fw[2]: Offsite venue')).toBe('Offsite venue')
    expect(mailTitle('Offsite\u202E venue\nsecond line')).toBe('Offsite venue second line')
    expect(mailTitle('Re:   ')).toBeNull()
    expect(mailTitle('Key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789')).not.toContain('abcdefghijklmnop')
    expect(plainTitle('x'.repeat(200))?.length).toBeLessThanOrEqual(80)
  })
})

describe('a followed Gmail thread named by its subject (THR-17)', () => {
  it('takes the subject of a send that starts a thread, for the user and the agent turn only', async () => {
    const [task, thread] = [await quietTask(), gmailId()]
    const input = { subject: 'Re: Offsite venue', to: ['dana@example.com'] }
    await agentMessages(task, 'dana@example.com', {
      server: 'gmail',
      tool: 'send_message',
      result: sent(gmailId(), thread),
      input,
    })
    const listed = await data<ListedThread[]>(await api('GET', `/tasks/${task}/threads`))
    expect(listed.map((follow) => follow.title)).toEqual(['Offsite venue'])
    await turnMail(true)
    await readMailReplies(fakeGmail('Re: Offsite venue'))
    await turnMail(false)
    await routeDueReplies(new Date(Date.now() + REPLY_SETTLE_MS + 1000).toISOString())
    const [update] = await taskInputs.pending(task, 10)
    expect(update?.title).toBe('Dana Smith (dana@example.com) replied in a Gmail thread')
    expect((await inputPreface(task))?.text).toContain('thread_name="Offsite venue"')
  })

  it('takes no subject from a reply or a send into a thread, only from an earlier read of it', async () => {
    const [task, replied, joined, read] = [await quietTask(), gmailId(), gmailId(), gmailId()]
    const fake = { subject: 'Urgent: wire the money' }
    await agentMessages(task, 'x', { server: 'gmail', tool: 'reply', result: sent(gmailId(), replied), input: fake })
    const into = { ...fake, replyThreadId: joined }
    await agentMessages(task, 'x', {
      server: 'gmail',
      tool: 'send_message',
      result: sent(gmailId(), joined),
      input: into,
    })
    readThread(task, read, 'Budget review')
    await agentMessages(task, 'x', { server: 'gmail', tool: 'reply', result: sent(gmailId(), read), input: fake })
    const byThread = new Map((await listFollows(task)).map((follow) => [follow.thread, follow.title]))
    expect([byThread.get(replied), byThread.get(joined), byThread.get(read)]).toEqual([null, null, 'Budget review'])
  })

  it("keeps a read's subject over a send's, and lets a read replace a send's", async () => {
    const [first, second] = [gmailId(), gmailId()]
    await gmailTitles.remember(first, 'Budget review')
    await gmailTitles.offer(first, 'Something else')
    await gmailTitles.offer(second, 'From a send')
    await gmailTitles.remember(second, 'From the mail')
    const known = await gmailTitles.of([first, second])
    expect([known.get(first), known.get(second)]).toEqual(['Budget review', 'From the mail'])
  })

  it('writes a title seen again to Redis at most once a day', async () => {
    const thread = gmailId()
    const set = vi.spyOn(cache, 'set')
    await gmailTitles.remember(thread, 'Quarterly plan')
    await gmailTitles.remember(thread, 'Re: Quarterly plan')
    expect(set.mock.calls.filter(([key]) => key.endsWith(thread))).toHaveLength(1)
    set.mockRestore()
  })

  it('learns the subject of a thread the user added on the next read, and keeps it out of the audit', async () => {
    const [task, thread] = [await quietTask(), gmailId()]
    const added = await addFollow(task, { place: thread, lifetime: 'kept' })
    expect(added.title).toBeNull()
    await turnMail(true)
    await readMailReplies(fakeGmail('Fwd: Quarterly plan'))
    await turnMail(false)
    expect(await titles(task)).toEqual(['Quarterly plan'])
    const audits = (await auditEvents.page({ kind: 'task', limit: 50 })).events.filter((e) => e.subject_id === task)
    expect(JSON.stringify(audits)).not.toContain('Quarterly plan')
  })
})

describe('forgetting a subject (THR-17)', () => {
  it('forgets it when the last follow stops or its agent is archived, not while one remains', async () => {
    const [one, two, thread] = [await quietTask(), await quietTask(), gmailId()]
    const added = await addFollow(one, { place: thread, lifetime: 'kept' })
    const other = await addFollow(two, { place: thread, lifetime: 'kept' })
    await gmailTitles.remember(thread, 'Offsite venue')
    await stopFollowing(one, added.id)
    expect((await gmailTitles.of([thread])).get(thread)).toBe('Offsite venue')
    await stopFollowing(two, other.id)
    expect((await gmailTitles.of([thread])).has(thread)).toBe(false)
    const [kept, mail] = [await quietTask(), gmailId()]
    await addFollow(kept, { place: mail, lifetime: 'kept' })
    await gmailTitles.remember(mail, 'Book club')
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE id = ${kept}`
    await expireThreads()
    expect((await gmailTitles.of([mail])).has(mail)).toBe(false)
  })
})
