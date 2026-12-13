import {
  messagingCallKind,
  RECOGNITIONS,
  type MarkFields,
  type MarkService,
  type MarkedService,
  type MessagingAdapter,
  type MessagingProfile,
  type MessagingTools,
  type SendFields,
  type SentPlace,
} from '@seti/shared'
import { oneLineName } from '../policy/plain-message.js'
import { sentPlace, sortedWords, textOf, type SortedLeads } from './field-reading.js'

/** Where a marked server's sends' threads live: Slack's and WhatsApp's sources; mail has none. */
const THREADS: Readonly<Record<MarkService, 'slack' | 'whatsapp' | null>> = {
  slack: 'slack',
  whatsapp: 'whatsapp',
  mail: null,
}

const LEADS: SortedLeads = {
  sorted: 'You sorted this as a send',
  unsorted: 'You have not sorted this tool yet, so it waits as a send',
  unsortedDelete: 'You have not sorted this tool yet, and its name says it deletes, so it waits for you',
  readBy: 'read by the arguments you named',
}

function sendFieldsOf(input: Record<string, unknown>, fields: MarkFields, mail: boolean): SendFields {
  const text = textOf(input, fields.body)
  const subject = mail ? textOf(input, fields.subject) : null
  const copies = fields.copies === undefined ? undefined : input[fields.copies]
  const listed = (Array.isArray(copies) ? copies : [copies]).filter((one): one is string => typeof one === 'string')
  return {
    recipient: textOf(input, fields.recipient),
    thread: textOf(input, fields.thread),
    body: text === null || fields.body === undefined ? null : { field: fields.body, text },
    ...(subject === null ? {} : { subject }),
    ...(listed.length === 0 ? {} : { copies: listed }),
  }
}

/**
 * The adapter of a server the user treats as Slack, mail or WhatsApp, from their mark: the tools
 * as they sorted them, every other tool a send, the send card from the arguments they named, and
 * threads followed only where the target service's own answer places a send they sorted as one.
 */
export function markedAdapter(service: MarkService, tools: MessagingTools, fields: MarkFields): MessagingAdapter {
  const marked: MarkedService = `marked-${service}`
  const profile: MessagingProfile = {
    service: marked,
    label: RECOGNITIONS[marked].label,
    threadService: THREADS[service],
    proof: { kind: 'marked' },
    tools,
    sortedBy: 'user',
  }
  const mail = service === 'mail'
  return {
    ...profile,
    sendFields: (input) => sendFieldsOf(input, fields, mail),
    namesIn: () => [],
    display: (id, name) => oneLineName(name ?? id),
    words: async ({ tool, input }) =>
      sortedWords(profile, { tool, input }, LEADS, async () => Promise.resolve({ fields, mail })),
    summary: async () => Promise.resolve(null),
    sentIn: (tool, input, result): SentPlace | null =>
      messagingCallKind(tools, tool) === 'send' ? sentPlace(THREADS[service], fields, input, result) : null,
  }
}
