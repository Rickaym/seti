import type { CallEnd } from './call-state'

/** Why the EA ended a call on its own, by the reason the call recorded. */
const BY_THE_EA: Partial<Record<CallEnd['reason'], string>> = {
  'bot-idle': 'Nobody spoke for a while, so the EA hung up',
  'server-closed': 'The EA closed the call',
}

/** What the page says when the EA ended a call, so a call never just disappears; null otherwise. */
export function endNotice(end: CallEnd | null): { title: string; description: string } | null {
  const why = end === null ? undefined : BY_THE_EA[end.reason]
  return why === undefined ? null : { title: 'The EA call ended', description: why }
}
