import type { ModIcon } from '@seti/mod-api'
import { CalendarOff, Focus, Phone, Video } from 'lucide-react'
import type { PresenceKind } from './presence.js'

/** The icon of each kind of event. */
export const KIND_ICON: Readonly<Record<PresenceKind, ModIcon>> = {
  meeting: Video,
  call: Phone,
  focus: Focus,
  away: CalendarOff,
}
