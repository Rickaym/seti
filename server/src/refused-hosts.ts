import {
  countableHost,
  ipLiteral,
  MACHINE_REFUSAL,
  refusedHost,
  type MessageBody,
  type MachineClass,
  type MessageRow,
  type RefusedReason,
} from '@seti/shared'
import { audit } from './audit.js'
import { messages, tasks } from './db.js'
import { hostLabel } from './egress-answers.js'
import { MAX_REFUSED_HOSTS } from './egress-refusals.js'
import { refusedHostLines } from './store/refused-hosts.js'
import { publish } from './task-events.js'

type Append = (taskId: string, body: MessageBody) => Promise<MessageRow>

const MAX_COUNT = 1_000_000_000

/** A host the agent chose could carry anything; only one the user could allow gets a line. */
const allowable = (host: string) => refusedHost.safeParse(host).data === host

/** A host the hard refuse list stopped gets a line when it is a plain name or address. */
const lineable = (host: string, reason: RefusedReason) =>
  reason === 'machine' ? countableHost(host) || ipLiteral(host) === host : allowable(host)

/** A host and port the sandbox refused, with how many times so far and why. */
interface Refused {
  host: string
  port: number
  count: number
  reason?: RefusedReason
  class?: MachineClass | undefined
}

/** What the audit adds for a host the hard refuse list stopped: the reason and the address class. */
const machineDetail = ({ reason, class: refused }: Refused) =>
  reason === 'machine' ? { reason, ...(refused === undefined ? {} : { class: refused }) } : {}

/** The transcript line's text and the audit summary's ending, by why the host was refused. */
const refusalWords = (label: string, reason: RefusedReason) =>
  reason === 'machine'
    ? { error: `Sandbox refused ${label}: ${MACHINE_REFUSAL}`, summary: `${label}, an address on this machine` }
    : { error: `Sandbox refused ${label}`, summary: label }

/**
 * Notes a host and port the agent's sandbox refused: on the first refusal of each host, port
 * and reason one quiet transcript line naming them, audited once; later refusals raise its count.
 */
export async function noteRefusedHost(taskId: string, refused: Refused, append: Append): Promise<void> {
  const { host, port, count, reason = 'allowlist' } = refused
  const task = await tasks.get(taskId)
  if (task === undefined || !lineable(host, reason)) {
    return
  }
  const counted = Math.min(count, MAX_COUNT)
  const line = await refusedHostLines.find(taskId, host, port, reason)
  if (line === undefined) {
    if ((await refusedHostLines.hosts(taskId)) >= MAX_REFUSED_HOSTS) {
      return
    }
    const words = refusalWords(hostLabel(host, port), reason)
    const payload = {
      error: words.error,
      refused_host: host,
      refused_port: port,
      refused_count: counted,
      ...(reason === 'machine' ? { refused_reason: reason } : {}),
    }
    await append(taskId, { kind: 'seti', payload })
    await audit.record({
      actor: 'system',
      kind: 'task.host_refused',
      subject_type: 'task',
      subject_id: taskId,
      summary: `The sandbox of task "${task.title}" refused ${words.summary}`,
      detail: { title: task.title, host, port, ...machineDetail(refused) },
    })
    return
  }
  if (counted <= line.count) {
    return
  }
  await refusedHostLines.count(taskId, line.id, counted)
  const row = await messages.get(taskId, line.id)
  if (row !== undefined) {
    publish(taskId, { type: 'updated', row })
  }
}
