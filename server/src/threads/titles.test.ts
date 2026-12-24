import { projectClaude, type ClaudeMessage, type ListedThread } from '@seti/shared'
import { describe, expect, it, vi } from 'vitest'
import { asAgent, asMod } from '../access.js'
import { now, sql, tasks } from '../db.js'
import { noteGmailReads } from '../gmail/reads.js'
import { auditEvents } from '../store/audit.js'
import { taskInputs } from '../store/inputs.js'
import { whatsappNames } from '../store/whatsapp-names.js'
import { EA_AUTH } from '../test-auth.js'
import { readMailReplies, type GmailSession } from './gmail-reader.js'
import { addFollow, listFollows } from './keep.js'
import { REPLY_SETTLE_MS, routeDueReplies } from './route.js'
import { gmailId, gmailMessage, gmailThread } from './test-gmail-kit.js'
import { api, data, quietTask } from './test-slack-kit.js'
import { agentMessages, bridgeMessage, bridgeWebhook, post } from './test-whatsapp-kit.js'
import { mailTitle, plainTitle } from './titles.js'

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
  it('takes the subject a send gave, and names the thread by it in a reply update', async () => {
    const [task, thread] = [await quietTask(), gmailId()]
    const input = { subject: 'Re: Offsite venue', to: ['dana@example.com'] }
    await agentMessages(task, 'dana@example.com', {
      server: 'gmail',
      tool: 'send_message',
      result: sent(gmailId(), thread),
      input,
    })
    expect(await titles(task)).toEqual(['Offsite venue'])
    await turnMail(true)
    await readMailReplies(fakeGmail('Re: Offsite venue'))
    await turnMail(false)
    await routeDueReplies(new Date(Date.now() + REPLY_SETTLE_MS + 1000).toISOString())
    const [update] = await taskInputs.pending(task, 10)
    expect(update?.title).toBe('Dana Smith (dana@example.com) replied in the Gmail thread "Offsite venue"')
  })

  it('takes the subject an earlier read of the thread gave, for a reply that names none', async () => {
    const [task, thread] = [await quietTask(), gmailId()]
    readThread(task, thread, 'Budget review')
    await agentMessages(task, 'x', { server: 'gmail', tool: 'reply', result: sent(gmailId(), thread) })
    expect(await titles(task)).toEqual(['Budget review'])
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

describe('a followed WhatsApp chat named by the name Seti learned (THR-17)', () => {
  it('names a group and a direct chat, and a group reply update names the group', async () => {
    const task = await quietTask()
    const group = '120363000000000077@g.us'
    const chat = '491700000077@s.whatsapp.net'
    const at = now()
    await whatsappNames.learn(
      [
        { jid: group, group: true, name: 'Team lunch', chatted: true },
        { jid: chat, group: false, name: 'Dana', chatted: true },
      ],
      'test',
      at,
    )
    await addFollow(task, { place: group, lifetime: 'kept' })
    await addFollow(task, { place: chat, lifetime: 'kept' })
    expect(new Set(await titles(task))).toEqual(new Set(['Team lunch', 'Dana']))
    const hook = await bridgeWebhook(`Titles ${task}`)
    await post(hook, bridgeMessage('491700000078@s.whatsapp.net'))
    await data(await api('PUT', `/channels/${hook.channel.id}/threads`, { replies: true, dms: true }))
    await post(hook, bridgeMessage(group, { quotedIsFromMe: true }))
    await routeDueReplies(new Date(Date.now() + REPLY_SETTLE_MS + 1000).toISOString())
    const titled = (await taskInputs.pending(task, 10)).map((input) => input.title)
    expect(titled).toContain('Dana replied in the WhatsApp group "Team lunch"')
  })
})

describe('who reads the titles', () => {
  it('gives them to the user, the EA and the agent that follows, never to another agent or a mod', async () => {
    const task = await quietTask()
    const group = '120363000000000088@g.us'
    await whatsappNames.learn([{ jid: group, group: true, name: 'Book club', chatted: true }], 'test', now())
    await addFollow(task, { place: group, lifetime: 'kept' })
    const ea = await data<ListedThread[]>(await api('GET', `/tasks/${task}/threads`, undefined, EA_AUTH))
    expect(ea.map((follow) => follow.title)).toEqual(['Book club'])
    const own = await tasks.get(task)
    const other = await tasks.get(await quietTask())
    if (own === undefined || other === undefined) {
      throw new Error('the test agents were not stored')
    }
    expect(await asAgent({ ...own, seti_control: 'full' }, async () => titles(task))).toEqual(['Book club'])
    expect(await asAgent({ ...other, seti_control: 'full' }, async () => titles(task))).toEqual([null])
    expect(await asMod({ id: 'some-mod', grants: [] }, async () => titles(task))).toEqual([null])
    await sql`DELETE FROM whatsapp_name WHERE jid = ${group}`
  })
})
