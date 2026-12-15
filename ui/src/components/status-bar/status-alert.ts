import type { LucideIcon } from 'lucide-react'
import { useConnection, WAITING } from '@/components/status-bar/connection'
import { flaggedTone, useHealthToneMap } from '@/components/status-bar/health-tones'
import { worstTone, type StatusTone } from '@/components/status-bar/tone'

/** A lost link, or the health items that warn or fail, with the worst of their tones. */
export type StatusAlert =
  { kind: 'link'; text: string; icon: LucideIcon } | { kind: 'check'; count: number; tone: StatusTone }

/**
 * What in Status wants a look now: a lost link first, since every item then shows only what it
 * last knew, else how many health items warn or fail. Nothing while all is well.
 */
export function useStatusAlert(): StatusAlert | null {
  const waiting = WAITING[useConnection().state]
  const tones = Object.values(useHealthToneMap())
  if (waiting !== undefined) {
    return { kind: 'link', ...waiting }
  }
  const count = tones.filter(flaggedTone).length
  return count === 0 ? null : { kind: 'check', count, tone: worstTone(tones) }
}

/** The alert in words, such as "2 things to check" or "Reconnecting". */
export function alertWords(alert: StatusAlert): string {
  if (alert.kind === 'link') {
    return alert.text
  }
  return `${String(alert.count)} ${alert.count === 1 ? 'thing' : 'things'} to check`
}
