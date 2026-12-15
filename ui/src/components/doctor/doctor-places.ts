import type { DoctorPlace } from '@seti/shared'
import {
  Bell,
  BellOff,
  Bot,
  Cpu,
  DatabaseBackup,
  Fingerprint,
  GitPullRequest,
  HardDrive,
  LockKeyhole,
  LogIn,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Stethoscope,
  type LucideIcon,
} from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { navigate } from '@/lib/route'
import { openStartPage } from '@/lib/start-context'

let open = false
const listeners = new Set<() => void>()

/** Opens or closes the Doctor list, which every frame draws in one place. */
export function setDoctorOpen(next: boolean): void {
  if (next === open) {
    return
  }
  open = next
  for (const listener of listeners) {
    listener()
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useDoctorOpen = (): boolean => useSyncExternalStore(subscribe, () => open)

const settings = (page: string) => () => {
  navigate('settings', page)
}

/** Each place's action on the setup list: its icon, its one or two words and where it goes. */
export const PLACES: Readonly<Record<DoctorPlace, { icon: LucideIcon; action: string; go: () => void }>> = {
  runtimes: { icon: Cpu, action: 'Runtimes', go: settings('runtimes') },
  signin: { icon: LockKeyhole, action: 'Sign-in', go: settings('signin') },
  notifications: { icon: Bell, action: 'Notifications', go: settings('notifications') },
  storage: { icon: HardDrive, action: 'Storage', go: settings('storage') },
  sandbox: { icon: ShieldCheck, action: 'Sandbox', go: settings('sandbox') },
  start: { icon: Plus, action: 'Start', go: openStartPage },
  doctor: {
    icon: Stethoscope,
    action: 'Details',
    go: () => {
      setDoctorOpen(true)
    },
  },
}

/** The icon each first-day item shows; a host section's failure shows a warning sign. */
export const ITEM_ICONS: Readonly<Record<string, LucideIcon>> = {
  runtime: LogIn,
  github: GitPullRequest,
  passkey: Fingerprint,
  push: BellOff,
  'first-agent': Bot,
  canary: ShieldAlert,
  backup: DatabaseBackup,
  disk: HardDrive,
}
