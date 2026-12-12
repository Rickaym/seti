import {
  mcpToolName,
  messagingCallKind,
  type MessagingAdapter,
  type MessagingCallKind,
  type MessagingService,
} from '@seti/shared'
import { WHATSAPP_ADAPTER } from './whatsapp.js'

const ADAPTERS: readonly MessagingAdapter[] = [WHATSAPP_ADAPTER]

/** Every messaging adapter Seti has. */
export const messagingAdapters = (): readonly MessagingAdapter[] => ADAPTERS

/** The adapter of a service a server proved to be; null for none or a service with no adapter. */
export const messagingAdapter = (service: MessagingService | null): MessagingAdapter | null =>
  ADAPTERS.find((adapter) => adapter.service === service) ?? null

/** What a full MCP tool name such as mcp__chat__send_message does by the adapter's patterns. */
export function adapterCallKind(adapter: MessagingAdapter, tool: string): MessagingCallKind | null {
  const name = mcpToolName(tool)
  return name === undefined ? null : messagingCallKind(adapter.tools, name)
}
