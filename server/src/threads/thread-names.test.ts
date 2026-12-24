import type { ListedThread, Task } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { asAgent, asMod } from '../access.js'
import { now, sql, tasks } from '../db.js'
import { inputPreface } from '../input-preface.js'
import { AGENT_INFO_TOOLS } from '../seti-tools/agent-info.js'
import { followedThreads } from '../seti-tools/followed-threads.js'
import { taskInputs } from '../store/inputs.js'
import { whatsappNames } from '../store/whatsapp-names.js'
import { EA_AUTH } from '../test-auth.js'
import { addFollow, listFollows } from './keep.js'
import { REPLY_SETTLE_MS, routeDueReplies } from './route.js'
import { api, data, quietTask } from './test-slack-kit.js'
import { bridgeMessage, bridgeWebhook, post } from './test-whatsapp-kit.js'

const titles = async (task: string) => (await listFollows(task)).map((follow) => follow.title)

async function agent(id: string): Promise<Task> {
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('the test agent was not stored')
  }
  return { ...task, seti_control: 'full' }
}

/** What list_waiting_updates answers the calling agent. */
async function waitingFor(caller: Task): Promise<string> {
  const tool = AGENT_INFO_TOOLS.find((one) => one.name === 'list_waiting_updates')
  if (tool === undefined) {
    throw new Error('list_waiting_updates is gone')
  }
  return JSON.stringify(await asAgent(caller, async () => tool.call({}, { caller })))
}

describe('a followed WhatsApp chat named by the name Seti learned (THR-17)', () => {
  it('names a group and a chat for the user, and a group reply only in its agent turn', async () => {
    const task = await quietTask()
    const group = '120363000000000077@g.us'
    const chat = '491700000077@s.whatsapp.net'
    await whatsappNames.learn(
      [
        { jid: group, group: true, name: 'Team lunch', chatted: true },
        { jid: chat, group: false, name: 'Dana', chatted: true },
      ],
      'test',
      now(),
    )
    await addFollow(task, { place: group, lifetime: 'kept' })
    await addFollow(task, { place: chat, lifetime: 'kept' })
    expect(new Set(await titles(task))).toEqual(new Set(['Team lunch', 'Dana']))
    const hook = await bridgeWebhook(`Titles ${task}`)
    await post(hook, bridgeMessage('491700000078@s.whatsapp.net'))
    await data(await api('PUT', `/channels/${hook.channel.id}/threads`, { replies: true, dms: true }))
    await post(hook, bridgeMessage(group, { quotedIsFromMe: true }))
    await routeDueReplies(new Date(Date.now() + REPLY_SETTLE_MS + 1000).toISOString())
    const stored = (await taskInputs.pending(task, 10)).map((input) => input.title)
    expect(stored).toEqual(['Dana replied in a WhatsApp group'])
    expect((await inputPreface(task))?.text).toContain('thread_name="Team lunch"')
    const other = await agent(await quietTask())
    const waiting = await waitingFor(other)
    expect(waiting).toContain('Dana replied in a WhatsApp group')
    expect(waiting).not.toContain('Team lunch')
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
    const [own, other] = [await agent(task), await agent(await quietTask())]
    expect(await asAgent(own, async () => titles(task))).toEqual(['Book club'])
    expect(await asAgent(other, async () => titles(task))).toEqual([null])
    expect(await asMod({ id: 'some-mod', grants: [] }, async () => titles(task))).toEqual([null])
    const shown = async (caller: Task) => (await asAgent(caller, async () => followedThreads(task))).map((t) => t.title)
    expect(await shown(own)).toEqual(['Book club'])
    expect(await shown(other)).toEqual([null])
    await sql`DELETE FROM whatsapp_name WHERE jid = ${group}`
  })
})
