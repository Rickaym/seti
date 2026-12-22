/**
 * A server the user chose to treat as Slack, mail or WhatsApp in MCP settings, with the tools it
 * sorted; its sorting only ever adds holds.
 */
export type MarkedService = 'marked-slack' | 'marked-mail' | 'marked-whatsapp'

/** A service a mod's messaging adapter reads, as `mod:<mod>.<adapter>`; it only ever adds holds. */
export type ModService = `mod:${string}`

/** The messaging services Seti itself has an adapter for. */
type SetiService = 'slack' | 'slack-client' | 'whatsapp' | 'gmail' | MarkedService

/**
 * A messaging service Seti can put a call of in plain words, known by where its server connects;
 * `slack-client` is a stdio Slack server the user marked as their own, a `marked-` service one
 * the user chose to treat as that kind of service, and a `mod:` service one a mod's adapter
 * reads.
 */
export type MessagingService = SetiService | ModService

/** What Seti recognises an MCP server as: a messaging service, or null for the generic form. */
export type RecognisedAs = MessagingService | null

/** Whether the service is one the user chose for the server rather than one Seti proved. */
export const isMarkedService = (service: MessagingService | null): service is MarkedService =>
  service?.startsWith('marked-') === true

/** Whether a mod's adapter reads the service. */
export const isModService = (service: string | null): service is ModService => service?.startsWith('mod:') === true

/** A mod adapter's service: `mod:<mod>.<adapter>`. */
export const modServiceOf = (mod: string, adapter: string): ModService => `mod:${mod}.${adapter}`

/** The mod a mod service belongs to, and the adapter's own id. */
export function modServiceParts(service: ModService): { mod: string; adapter: string } {
  const [mod = '', adapter = ''] = service.slice('mod:'.length).split('.')
  return { mod, adapter }
}

/**
 * Whether the service's reading came from the user or a mod rather than Seti: such a reading only
 * adds holds, so no call of it is quick and a starter set allows no more than without it.
 */
export const addsHoldsOnly = (service: MessagingService | null): boolean =>
  isMarkedService(service) || isModService(service)

interface Recognition {
  /** One or two words for the server's row. */
  label: string
  /** What the recognition brings, or that the server gets the generic form. */
  brings: string
}

const SLACK_BRINGS =
  'Seti shows channels and people by name, lets you edit a message before it sends, and follows the threads agents post in.'

const MARKED_HOLDS =
  'Every send, and every tool you did not sort, waits for you; a send shows who it goes to and its message.'

/** The words for each recognition Seti words itself, the generic form's included. */
export const RECOGNITIONS: Readonly<Record<SetiService | 'generic', Recognition>> = {
  slack: { label: 'Slack', brings: `Recognised as Slack. ${SLACK_BRINGS}` },
  'slack-client': { label: 'Slack client', brings: `Marked as your Slack. ${SLACK_BRINGS}` },
  gmail: {
    label: 'Gmail',
    brings:
      "Recognised as Google's Gmail. A send shows as an email with To, Cc and Subject, and Mail replies follows the threads agents start.",
  },
  whatsapp: {
    label: 'WhatsApp',
    brings:
      "Recognised as WhatsApp. Seti shows chats by name, lets you edit a message before it sends, and routes replies from the bridge's webhook.",
  },
  'marked-slack': {
    label: 'As Slack',
    brings: `Treated as Slack, as you chose. ${MARKED_HOLDS} Seti follows a Slack thread a send names.`,
  },
  'marked-mail': {
    label: 'As mail',
    brings: `Treated as mail, as you chose. ${MARKED_HOLDS} Seti follows no threads it starts.`,
  },
  'marked-whatsapp': {
    label: 'As WhatsApp',
    brings: `Treated as WhatsApp, as you chose. ${MARKED_HOLDS} Seti follows a chat a send names.`,
  },
  generic: {
    label: 'Generic',
    brings:
      'Not a messaging service Seti recognises. Its calls show their own fields, and Seti follows no threads it starts.',
  },
}

/** The words of a mod adapter's recognition, naming the mod; what it reads only adds holds. */
const modRecognition = (service: ModService): Recognition => ({
  label: 'By mod',
  brings: `Read by the ${modServiceParts(service).mod} mod. Every send, and every tool it did not sort, waits for you; a send shows only what its call holds.`,
})

/** The recognition of a server, its words keyed by service or by the generic form. */
export const recognitionOf = (recognised: RecognisedAs): Recognition =>
  isModService(recognised) ? modRecognition(recognised) : RECOGNITIONS[recognised ?? 'generic']

const SERVICE_WORDS: Readonly<Record<SetiService, string>> = {
  slack: 'Slack',
  'slack-client': 'your Slack',
  gmail: 'Gmail',
  whatsapp: 'WhatsApp',
  'marked-slack': 'Slack',
  'marked-mail': 'mail',
  'marked-whatsapp': 'WhatsApp',
}

/** Why a server is not recognised where a folder's own server of that name runs in its place. */
export const shadowNote = (service: MessagingService): string =>
  `Another server with this name is set up in this folder, so Seti does not treat it as ${
    isModService(service) ? `the ${modServiceParts(service).mod} mod's service` : SERVICE_WORDS[service]
  } here.`

/** The line a request in the generic form carries when Seti does not recognise its server. */
export const UNRECOGNISED_NOTE =
  "Seti does not recognise this server as a messaging service, so this shows the call's own fields."
