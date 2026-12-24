import { CUSTOM_WEBHOOK_SOURCE, HOME_SOURCE_LIVE_MS, type HomeSource, type HomeSourceWake } from '@seti/shared'
import { webhookSender } from './channels/source-info.js'
import { homeSources, type ChannelWake, type ThreadWake } from './store/home-sources.js'
import { placeTitles } from './threads/thread-names.js'

const DAY_MS = 86_400_000

interface Fired {
  task_id: string
  last_fired_at: string | null
  fired_since: number
}

const later = (a: string | null, b: string | null) => (a === null || (b !== null && b > a) ? b : a)

/** Folds one agent's row into its source, which the first row of the source creates. */
function gather<T extends Fired>(
  rows: readonly T[],
  keyOf: (row: T) => string,
  start: (row: T) => Omit<HomeSource, 'wakes' | 'last_fired_at' | 'fired_24h'>,
  liveSince: string,
): HomeSource[] {
  const sources = new Map<string, HomeSource>()
  for (const row of rows) {
    const key = keyOf(row)
    const known = sources.get(key) ?? { ...start(row), wakes: [], last_fired_at: null, fired_24h: 0 }
    const wake: HomeSourceWake = { task_id: row.task_id, live: (row.last_fired_at ?? '') >= liveSince }
    sources.set(key, {
      ...known,
      wakes: [...known.wakes, wake],
      last_fired_at: later(known.last_fired_at, row.last_fired_at),
      fired_24h: known.fired_24h + row.fired_since,
    })
  }
  return [...sources.values()]
}

/** A webhook sender's brand mark, such as github; null for pollers, reminders and custom ones. */
function senderMark(row: ChannelWake): string | null {
  if (row.source !== 'webhook' || row.preset === CUSTOM_WEBHOOK_SOURCE) {
    return null
  }
  return webhookSender(row.preset).sender.icon
}

/** A thread's place as Seti names it without a person in it: `#deploys`, a WhatsApp group. */
export function threadName(row: Pick<ThreadWake, 'service' | 'container' | 'thread' | 'channel_name'>): string {
  if (row.service === 'gmail') {
    return 'Gmail thread'
  }
  if (row.service === 'whatsapp') {
    return row.container.endsWith('@g.us') ? 'WhatsApp group' : 'WhatsApp chat'
  }
  if (row.service !== 'slack') {
    return `${row.service} thread`
  }
  const chat = row.channel_name === null ? 'Slack channel' : `#${row.channel_name}`
  return row.thread === row.container ? chat : `${chat} thread`
}

/** Channels agents subscribe to, threads they follow and desks that are on, and whom each wakes. */
export async function homeSourceList(now: number): Promise<HomeSource[]> {
  const since = new Date(now - DAY_MS).toISOString()
  const liveSince = new Date(now - HOME_SOURCE_LIVE_MS).toISOString()
  const [channels, threads, desks] = await Promise.all([
    homeSources.channels(since),
    homeSources.threads(since),
    homeSources.desks(since),
  ])
  const titles = await placeTitles(threads.map((row) => ({ ...row, channel: row.container })))
  return [
    ...gather(
      channels,
      (row) => row.channel_id,
      (row) => ({
        id: `channel:${row.channel_id}`,
        kind: row.source,
        service: senderMark(row),
        name: row.name,
        title: null,
        channel_id: row.channel_id,
      }),
      liveSince,
    ),
    ...gather(
      threads.map((row, index) => ({ ...row, title: titles[index] ?? null })),
      (row) => `${row.service}:${row.container}:${row.thread}`,
      (row) => ({
        id: `thread:${String(row.follow_id)}`,
        kind: 'thread',
        service: row.service,
        name: threadName(row),
        title: row.title,
        channel_id: null,
      }),
      liveSince,
    ),
    ...gather(
      desks,
      (row) => row.task_id,
      (row) => ({
        id: `desk:${row.task_id}`,
        kind: 'desk',
        service: null,
        name: 'Desk',
        title: null,
        channel_id: null,
      }),
      liveSince,
    ),
  ]
}
