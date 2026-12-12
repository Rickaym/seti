import { Registry } from '@seti/shared'
import { useSyncExternalStore, type ComponentType } from 'react'
import { DoctorItem } from '@/components/doctor/DoctorItem'
import { EaItem } from '@/components/ea/EaItem'
import { EaRow } from '@/components/ea/EaRow'
import { AccountItem } from '@/components/status-bar/AccountItem'
import { ApiStatusItem } from '@/components/status-bar/ApiStatusItem'
import { AwayItem } from '@/components/status-bar/AwayItem'
import { BackupItem } from '@/components/status-bar/BackupItem'
import { ChannelsItem } from '@/components/status-bar/ChannelsItem'
import { DiskItem } from '@/components/status-bar/DiskItem'
import { McpItem } from '@/components/status-bar/McpItem'
import { MemoryItem } from '@/components/status-bar/MemoryItem'
import { MissedItem } from '@/components/status-bar/MissedItem'
import { NeedsYouItem } from '@/components/status-bar/NeedsYouItem'
import { PermissionModeItem } from '@/components/status-bar/PermissionModeItem'
import { PushItem } from '@/components/status-bar/PushItem'
import { ResourcesItem } from '@/components/status-bar/ResourcesItem'
import { SandboxItem } from '@/components/status-bar/SandboxItem'
import { UpdateItem } from '@/components/status-bar/UpdateItem'

/** Work that needs a look on the left; plan usage, then health past a hairline on the right. */
type StatusSlot = 'work' | 'account' | 'health'

export interface StatusItem {
  key: string
  /** What its error boundary calls it when it crashes. */
  name: string
  slot: StatusSlot
  view: ComponentType
  /** What the Status list shows when the item folds there, if not its view drawn as a row. */
  row?: ComponentType
}

/** The items of the status bar, Seti's own and the ones enabled mods add, in the work slot. */
export const statusBarItems = new Registry<StatusItem>('status bar item', (item) => item.key)

for (const item of [
  { key: 'update', name: 'Update', slot: 'work', view: UpdateItem },
  { key: 'ea', name: 'EA', slot: 'work', view: EaItem, row: EaRow },
  { key: 'needs-you', name: 'Agents that need you', slot: 'work', view: NeedsYouItem },
  { key: 'away', name: 'Away', slot: 'work', view: AwayItem },
  { key: 'missed', name: 'Missed', slot: 'work', view: MissedItem },
  { key: 'account', name: 'Account', slot: 'account', view: AccountItem },
  { key: 'resources', name: 'Resources', slot: 'health', view: ResourcesItem },
  { key: 'disk', name: 'Disk', slot: 'health', view: DiskItem },
  { key: 'memory', name: 'Memory', slot: 'health', view: MemoryItem },
  { key: 'push', name: 'Push', slot: 'health', view: PushItem },
  { key: 'backup', name: 'Backup', slot: 'health', view: BackupItem },
  { key: 'mcp', name: 'MCP servers', slot: 'health', view: McpItem },
  { key: 'channels', name: 'Channels', slot: 'health', view: ChannelsItem },
  { key: 'api', name: 'API status', slot: 'health', view: ApiStatusItem },
  { key: 'sandbox', name: 'Sandbox', slot: 'health', view: SandboxItem },
  { key: 'permission-mode', name: 'Permission mode', slot: 'health', view: PermissionModeItem },
  { key: 'doctor', name: 'Doctor', slot: 'health', view: DoctorItem },
] as const) {
  statusBarItems.register(item)
}

/** The items of one slot, as they change while mods turn on and off. */
export function useStatusItems(slot: StatusSlot): StatusItem[] {
  return useSyncExternalStore(statusBarItems.subscribe, statusBarItems.list).filter((item) => item.slot === slot)
}

/** The one item the Calm sky keeps beside a live EA call. */
export const NEEDS_YOU = 'needs-you'

/** Items the Calm sidebar's Status section leaves out: the sky's, and the EA, which has its row. */
const ELSEWHERE: ReadonlySet<string> = new Set([NEEDS_YOU, 'ea'])

/** The work items the Calm sky leaves to the Status section, then the plan, in their order. */
export function useListedItems(): StatusItem[] {
  const work = useStatusItems('work').filter((item) => !ELSEWHERE.has(item.key))
  return [...work, ...useStatusItems('account')]
}
