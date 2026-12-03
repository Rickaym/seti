import type { FollowLifetime } from '@seti/shared'
import { CalendarDays, Clock3, Infinity as Forever, type LucideIcon } from 'lucide-react'

/** Each lifetime's word, icon and plain consequence. */
export const LIFETIMES: Readonly<Record<FollowLifetime, { label: string; icon: LucideIcon; hint: string }>> = {
  day: { label: 'Day', icon: Clock3, hint: 'Ends a day after the last message there, a week at most' },
  week: { label: 'Week', icon: CalendarDays, hint: 'Ends a week after the last message there, 30 days at most' },
  kept: { label: 'Kept', icon: Forever, hint: 'Never ends on its own; it stays until you stop it' },
}
