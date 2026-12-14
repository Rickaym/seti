import {
  isModService,
  mcpToolName,
  profileCallKind,
  type MessagingAdapter,
  type MessagingCallKind,
  type MessagingService,
} from '@seti/shared'
import { GMAIL_ADAPTER } from './gmail.js'
import { modAdapter } from './mod-adapter.js'
import { modMessagingAdapters } from './mod-adapters.js'
import { SLACK_ADAPTER, SLACK_CLIENT_ADAPTER } from './slack.js'
import { WHATSAPP_ADAPTER } from './whatsapp.js'

const ADAPTERS: readonly MessagingAdapter[] = [WHATSAPP_ADAPTER, SLACK_ADAPTER, SLACK_CLIENT_ADAPTER, GMAIL_ADAPTER]

/** Every messaging adapter Seti itself has. */
export const messagingAdapters = (): readonly MessagingAdapter[] => ADAPTERS

/**
 * The adapter of a service a server proved to be, a running mod's included; null for none or a
 * service with no adapter.
 */
export function messagingAdapter(service: MessagingService | null): MessagingAdapter | null {
  if (isModService(service)) {
    const entry = modMessagingAdapters.get(service)
    return entry === undefined ? null : modAdapter(entry)
  }
  return ADAPTERS.find((adapter) => adapter.service === service) ?? null
}

/**
 * What a full MCP tool name such as mcp__chat__send_message does by the adapter's patterns; a
 * tool the user left unsorted on a server they marked is a send.
 */
export function adapterCallKind(adapter: MessagingAdapter, tool: string): MessagingCallKind | null {
  const name = mcpToolName(tool)
  return name === undefined ? null : profileCallKind(adapter, name)
}
