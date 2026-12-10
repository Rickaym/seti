/**
 * A messaging service Seti can put a call of in plain words, known by where its server connects;
 * `slack-client` is a stdio Slack server the user marked as their own.
 */
export type MessagingService = 'slack' | 'slack-client' | 'whatsapp' | 'gmail'

/** What Seti recognises an MCP server as: a messaging service, or null for the generic form. */
export type RecognisedAs = MessagingService | null

interface Recognition {
  /** One or two words for the server's row. */
  label: string
  /** What the recognition brings, or that the server gets the generic form. */
  brings: string
}

const SLACK_BRINGS =
  'Seti shows channels and people by name, lets you edit a message before it sends, and follows the threads agents post in.'

/** The words for each recognition, the generic form's included. */
export const RECOGNITIONS: Readonly<Record<MessagingService | 'generic', Recognition>> = {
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
  generic: {
    label: 'Generic',
    brings:
      'Not a messaging service Seti recognises. Its calls show their own fields, and Seti follows no threads it starts.',
  },
}

/** The recognition of a server, its words keyed by service or by the generic form. */
export const recognitionOf = (recognised: RecognisedAs): Recognition => RECOGNITIONS[recognised ?? 'generic']

/** The line a request in the generic form carries when Seti does not recognise its server. */
export const UNRECOGNISED_NOTE =
  "Seti does not recognise this server as a messaging service, so this shows the call's own fields."
