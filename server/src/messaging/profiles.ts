import { RECOGNITIONS, type MessagingProfile } from '@seti/shared'
import { GMAIL_PATTERNS } from '../policy/plain-gmail-table.js'
import { SLACK_CLIENT_PATTERNS } from '../policy/plain-slack-client.js'
import { SLACK_PATTERNS } from '../policy/plain-slack.js'
import { WHATSAPP_TOOLS } from '../policy/plain-whatsapp.js'

/** The host Google runs its Gmail MCP server on, as the connector catalogue declares it. */
export const GMAIL_HOST = 'gmailmcp.googleapis.com'

/** WhatsApp through a bridge the user runs on the host, such as whatsapp-mcp. */
export const WHATSAPP_PROFILE: MessagingProfile = {
  service: 'whatsapp',
  label: RECOGNITIONS.whatsapp.label,
  threadService: 'whatsapp',
  proof: { kind: 'host_program', words: ['whatsapp'] },
  tools: WHATSAPP_TOOLS,
  sortedBy: 'seti',
}

/** Slack's own MCP server, as its plugin or the user's config declares it on slack.com. */
export const SLACK_PROFILE: MessagingProfile = {
  service: 'slack',
  label: RECOGNITIONS.slack.label,
  threadService: 'slack',
  proof: { kind: 'remote', hosts: ['slack.com', '.slack.com'] },
  tools: SLACK_PATTERNS,
  sortedBy: 'seti',
}

/** A stdio Slack server the user marked as theirs, such as slack-mcp-server with their own token. */
export const SLACK_CLIENT_PROFILE: MessagingProfile = {
  service: 'slack-client',
  label: RECOGNITIONS['slack-client'].label,
  threadService: 'slack',
  proof: { kind: 'marked' },
  tools: SLACK_CLIENT_PATTERNS,
  sortedBy: 'seti',
}

/** Google's own Gmail MCP server. */
export const GMAIL_PROFILE: MessagingProfile = {
  service: 'gmail',
  label: RECOGNITIONS.gmail.label,
  threadService: 'gmail',
  proof: { kind: 'remote', hosts: [GMAIL_HOST] },
  tools: GMAIL_PATTERNS,
  sortedBy: 'seti',
}

/** The services Seti recognises through an adapter, by what proves a server is each. */
export const MESSAGING_PROFILES: readonly MessagingProfile[] = [
  WHATSAPP_PROFILE,
  SLACK_PROFILE,
  SLACK_CLIENT_PROFILE,
  GMAIL_PROFILE,
]
