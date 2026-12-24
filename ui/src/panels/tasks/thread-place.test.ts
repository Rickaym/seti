import type { ListedThread, ThreadInput } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { namedUpdateTitle, threadHint, threadKind, threadPlace } from './thread-place'

const NOW = Date.parse('2026-12-17T15:00:00Z')

const follow = (fields: Partial<ListedThread>): ListedThread => ({
  id: 1,
  task_id: 't',
  service: 'slack',
  space: 'acme',
  channel: 'C0DEPLOYS01',
  thread: 'C0DEPLOYS01',
  since: '1700000000.000100',
  url: null,
  last_sent_at: '2026-12-17T14:00:00Z',
  last_activity_at: '2026-12-17T14:00:00Z',
  replies: 0,
  stopped_at: null,
  stop_reason: null,
  created_at: '2026-12-10T09:00:00Z',
  lifetime: 'day',
  every: false,
  channel_name: 'deploys',
  title: null,
  ends_at: null,
  waiting: null,
  read_error: null,
  ...fields,
})

const tsOf = (iso: string) => `${String(Date.parse(iso) / 1000)}.000100`

describe('threadPlace', () => {
  it('names a whole channel by the channel alone', () => {
    expect(threadPlace(follow({}), NOW)).toBe('#deploys')
    expect(threadHint(follow({}))).toBe('The whole channel C0DEPLOYS01')
  })

  it('tells two threads in one channel apart by when each started', () => {
    const today = follow({ thread: tsOf('2026-12-17T13:05:00Z') })
    const older = follow({ thread: tsOf('2026-12-03T13:05:00Z') })
    const [first, second] = [threadPlace(today, NOW), threadPlace(older, NOW)]
    expect(first).toMatch(/^#deploys, thread \S/)
    expect(second).toMatch(/^#deploys, thread \S/)
    expect(first).not.toBe(second)
    expect(second.length).toBeLessThan(40)
    expect(threadHint(today)).toMatch(/^A thread in C0DEPLOYS01, started /)
  })

  it('says when a channel name is not known yet', () => {
    const unnamed = follow({ channel_name: null, thread: tsOf('2026-12-17T13:05:00Z') })
    expect(threadPlace(unnamed, NOW)).toMatch(/^channel C0DEPLOYS01, thread /)
    expect(threadHint(unnamed)).toMatch(/^A thread in C0DEPLOYS01, name not seen yet, started /)
  })

  it('tells Gmail threads apart by when Seti began following each', () => {
    const mail = (created: string) =>
      follow({ service: 'gmail', channel: '18c2f0a1e2e00001', thread: '18c2f0a1e2e00001', created_at: created })
    const [first, second] = [mail('2026-12-17T10:00:00Z'), mail('2026-12-11T10:00:00Z')]
    expect(threadPlace(first, NOW)).toMatch(/^Gmail thread \S/)
    expect(threadPlace(first, NOW)).not.toBe(threadPlace(second, NOW))
    expect(threadHint(first)).toMatch(/^The thread 18c2f0a1e2e00001, followed since /)
  })

  it('names a WhatsApp chat by its number, as before', () => {
    const chat = follow({
      service: 'whatsapp',
      channel: '15550001111@s.whatsapp.net',
      thread: '15550001111@s.whatsapp.net',
    })
    expect(threadPlace(chat, NOW)).toBe('WhatsApp +15550001111')
    expect(threadHint(chat)).toBe('The chat 15550001111@s.whatsapp.net')
  })

  it('names a Gmail thread by its subject, with its kind and ids in the tooltip', () => {
    const mail = follow({ service: 'gmail', channel: '18c2f0a1e2e00001', thread: '18c2f0a1e2e00001' })
    const titled = { ...mail, title: 'Offsite venue' }
    expect(threadPlace(titled, NOW)).toBe('Offsite venue')
    expect(threadKind(titled)).toBe('Gmail')
    expect(threadHint(titled)).toMatch(/^Gmail: Offsite venue\. The thread 18c2f0a1e2e00001, followed since /)
    expect(threadKind(mail)).toBeNull()
  })

  it('names a WhatsApp group and a direct chat by the names Seti learned', () => {
    const group = follow({ service: 'whatsapp', channel: '120363000000000001@g.us', thread: '120363000000000001@g.us' })
    const chat = follow({
      service: 'whatsapp',
      channel: '15550001111@s.whatsapp.net',
      thread: '15550001111@s.whatsapp.net',
    })
    expect(threadPlace({ ...group, title: 'Team lunch' }, NOW)).toBe('Team lunch')
    expect(threadKind({ ...group, title: 'Team lunch' })).toBe('WhatsApp group')
    expect(threadPlace(group, NOW)).toBe('WhatsApp group')
    expect(threadPlace({ ...chat, title: 'Dana' }, NOW)).toBe('Dana')
    expect(threadHint({ ...chat, title: 'Dana' })).toBe('WhatsApp chat: Dana. The chat 15550001111@s.whatsapp.net')
  })

  it('keeps a Slack follow named by its channel, whatever its title', () => {
    expect(threadPlace(follow({ title: 'ignored' }), NOW)).toBe('#deploys')
    expect(threadKind(follow({ title: 'ignored' }))).toBeNull()
  })

  it('names the thread of a reply update by the followed thread title, else keeps its own title', () => {
    const group = follow({ service: 'whatsapp', channel: '120363000000000001@g.us', thread: '120363000000000001@g.us' })
    const reply = { kind: 'reply', subject: 'Dana', title: 'Dana replied in a WhatsApp group' } as ThreadInput
    expect(namedUpdateTitle(reply, { ...group, title: 'Team lunch' })).toBe(
      'Dana replied in the WhatsApp group "Team lunch"',
    )
    expect(namedUpdateTitle(reply, group)).toBe('Dana replied in a WhatsApp group')
    expect(namedUpdateTitle(reply, null)).toBe('Dana replied in a WhatsApp group')
    const mail = follow({
      service: 'gmail',
      channel: '18c2f0a1e2e00001',
      thread: '18c2f0a1e2e00001',
      title: 'Offsite venue',
    })
    const unread = {
      kind: 'unreadable',
      subject: 'Seti',
      title: 'Seti cannot read a Gmail thread you follow',
    } as ThreadInput
    expect(namedUpdateTitle(unread, mail)).toBe('Seti cannot read the Gmail thread "Offsite venue" you follow')
  })
})
