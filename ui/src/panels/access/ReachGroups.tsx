import {
  REACH_GROUPS,
  REACH_PAGE_LABELS,
  type AccessItem,
  type AgentReach,
  type ReachGroup,
  type ReachItem,
  type ReachState,
} from '@seti/shared'
import {
  Blocks,
  Bot,
  ChevronRight,
  Container,
  FolderOpen,
  Globe,
  KeyRound,
  LogIn,
  Power,
  Settings,
  type LucideIcon,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Badge, type BadgeVariant } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { AllowHost } from '@/panels/tasks/AllowHost'
import { reachKey, showControl } from './access'

const GROUPS: Readonly<Record<ReachGroup, { label: string; icon: LucideIcon }>> = {
  network: { label: 'Network', icon: Globe },
  keys: { label: 'Keys', icon: KeyRound },
  tools: { label: 'Tools', icon: Blocks },
  files: { label: 'Files', icon: FolderOpen },
  seti: { label: 'Seti', icon: Bot },
  docker: { label: 'Docker', icon: Container },
}

/** Each state as a row and a summary name it; off and this machine's own read muted, never red. */
const STATE_WORDS: Readonly<Record<ReachState, string>> = {
  on: 'on',
  limited: 'not working',
  host: "this machine's",
  off: 'off',
}

const STATE_BADGE: Readonly<Record<ReachState, BadgeVariant>> = {
  on: 'outline',
  limited: 'warning',
  host: 'muted',
  off: 'muted',
}

/** Where a switch lever lives: in this dialog by its key, or in a tab of the agent's settings. */
export type SettingsTab = 'general' | 'access'

/** What the dialog does for each kind of lever; the dialog is always the user's. */
export interface LeverActions {
  taskId: string
  /** The dialog's access items, which a lever turns on in place. */
  items: readonly AccessItem[]
  turnOn: (item: AccessItem) => void
  close: () => void
  settings: (tab: SettingsTab) => void
  signIn: (server: string) => void
}

/** A switch kept outside the dialog: the tab that holds it and its name. */
function outsideSwitch(key: string): { tab: SettingsTab; label: string } | null {
  if (key === 'sandbox') {
    return { tab: 'access', label: 'Sandbox' }
  }
  if (key === 'host_network') {
    return { tab: 'access', label: 'Host network' }
  }
  if (key === 'home_access') {
    return { tab: 'access', label: 'Home folders' }
  }
  return key.startsWith('folder:') ? { tab: 'general', label: 'Folders' } : null
}

const SWITCH_LABELS: Readonly<Record<string, string>> = {
  docker: 'Docker',
  seti_control: 'Seti control',
  workers: 'Workers',
}

const LEVER_BUTTON = 'pointer-coarse:h-11 pointer-coarse:px-3'

interface LeverButtonProps {
  icon: LucideIcon
  label: string
  /** Gets the button, so a lever can find its control in the same dialog. */
  onClick: (from: HTMLElement) => void
}

function LeverButton({ icon: Icon, label, onClick }: LeverButtonProps) {
  return (
    <Button
      size="xs"
      variant="outline"
      className={LEVER_BUTTON}
      onClick={(e) => {
        onClick(e.currentTarget)
      }}
    >
      <Icon aria-hidden />
      {label}
    </Button>
  )
}

function SwitchLever({ item, leverKey, act }: { item: ReachItem; leverKey: string; act: LeverActions }) {
  const outside = outsideSwitch(leverKey)
  if (outside !== null) {
    return (
      <LeverButton
        icon={Settings}
        label={outside.label}
        onClick={() => {
          act.settings(outside.tab)
        }}
      />
    )
  }
  const named = SWITCH_LABELS[leverKey]
  const access = act.items.find((entry) => reachKey(entry) === leverKey)
  if (named === undefined && item.state === 'off' && access !== undefined) {
    return (
      <LeverButton
        icon={Power}
        label="Turn on"
        onClick={() => {
          act.turnOn(access)
        }}
      />
    )
  }
  return (
    <LeverButton
      icon={Power}
      label={named ?? 'Switch'}
      onClick={(from) => {
        showControl(from.closest('[role="dialog"]'), leverKey)
      }}
    />
  )
}

/** The one lever of an item that is not plainly on, as a button; none to leave the sandbox. */
function Lever({ item, reach, act }: { item: ReachItem; reach: AgentReach; act: LeverActions }) {
  const { lever } = item
  switch (lever.kind) {
    case 'none':
      return null
    case 'allow_host':
      return <AllowHost taskId={act.taskId} host={lever.host} className={LEVER_BUTTON} />
    case 'sign_in':
      return (
        <LeverButton
          icon={LogIn}
          label="Sign in"
          onClick={() => {
            act.signIn(lever.server)
          }}
        />
      )
    case 'page':
      return (
        <LeverButton
          icon={Settings}
          label={REACH_PAGE_LABELS[lever.page]}
          onClick={() => {
            act.close()
            navigate('settings', lever.page)
          }}
        />
      )
    case 'switch':
      return lever.key === 'sandbox' && reach.isolation === 'closed' ? null : (
        <SwitchLever item={item} leverKey={lever.key} act={act} />
      )
  }
}

/** Counted use, where Seti counts the item: calls and the last day in the window. */
function Used({ item }: { item: ReachItem }) {
  if (item.used === null) {
    return null
  }
  const { requests, last_day: day } = item.used
  return (
    <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
      {`${String(requests)} ${requests === 1 ? 'use' : 'uses'}, last ${day}`}
    </span>
  )
}

function ReachRow({ item, reach, act }: { item: ReachItem; reach: AgentReach; act: LeverActions }) {
  const plain = item.state === 'on'
  return (
    <li data-state={item.state} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1.5">
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className={cn('truncate font-medium', !plain && 'text-muted-foreground')}>{item.name}</span>
          <Badge variant={STATE_BADGE[item.state]}>{STATE_WORDS[item.state]}</Badge>
        </div>
        {item.detail !== null && <div className="truncate text-2xs text-muted-foreground">{item.detail}</div>}
        {item.why !== null && <p className="text-2xs text-muted-foreground">{item.why.text}</p>}
      </div>
      <Used item={item} />
      {!plain && <Lever item={item} reach={reach} act={act} />}
    </li>
  )
}

/** A group's one-line summary: how many items are in each state. */
function summary(items: readonly ReachItem[]): string {
  const counts = (Object.keys(STATE_WORDS) as ReachState[]).flatMap((state) => {
    const n = items.filter((item) => item.state === state).length
    return n === 0 ? [] : [`${String(n)} ${STATE_WORDS[state]}`]
  })
  return counts.join(', ')
}

function Group({ group, children, items }: { group: ReachGroup; items: readonly ReachItem[]; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const { label, icon: Icon } = GROUPS[group]
  const counts = summary(items)
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="min-w-0 border-b border-border last:border-b-0">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          aria-label={`${label}, ${counts}`}
          className="focus-ring-inset flex w-full min-w-0 items-center gap-1.5 px-2.5 py-1.5 text-left pointer-coarse:min-h-11"
        >
          <ChevronRight className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-90')} aria-hidden />
          <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="font-medium">{label}</span>
          <span className="min-w-0 truncate text-2xs text-muted-foreground">{counts}</span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul aria-label={`${label} items`} className="min-w-0 divide-y divide-border border-t border-border">
          {children}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * The agent's reach in six groups, each closed to its summary: every item with its state, and
 * for each one not plainly on Seti's reason and the one lever that changes it.
 */
export function ReachGroups({ reach, act }: { reach: AgentReach; act: LeverActions }) {
  return (
    <section aria-label="Reach" className="min-w-0 border border-input text-xs">
      {REACH_GROUPS.map((group) => {
        const items = reach.items.filter((item) => item.group === group)
        return items.length === 0 ? null : (
          <Group key={group} group={group} items={items}>
            {items.map((item) => (
              <ReachRow key={item.key} item={item} reach={reach} act={act} />
            ))}
          </Group>
        )
      })}
    </section>
  )
}
