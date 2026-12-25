import { REACH_PAGE_LABELS, type AccessItem, type AgentReach, type ReachLever, type ReachState } from '@seti/shared'
import { ChevronRight, FolderPlus, LogIn, Power, Settings, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { CHEVRON_TURN } from '@/lib/motion'
import { navigate } from '@/lib/route'
import { cn } from '@/lib/utils'
import { AllowHost } from '@/panels/tasks/AllowHost'
import { reachKey, showControl } from './access'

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

function SwitchLever({ state, leverKey, act }: { state: ReachState; leverKey: string; act: LeverActions }) {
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
  if (named === undefined && state === 'off' && access !== undefined) {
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

interface LeverProps {
  lever: ReachLever
  state: ReachState
  reach: AgentReach
  act: LeverActions
}

/** The one lever of an item that is not plainly on, as a button; none to leave the sandbox. */
export function Lever({ lever, state, reach, act }: LeverProps) {
  switch (lever.kind) {
    case 'none':
      return null
    case 'allow_host':
      return <AllowHost taskId={act.taskId} host={lever.host} className={LEVER_BUTTON} />
    case 'add_folder':
      return (
        <LeverButton
          icon={FolderPlus}
          label="Add folder"
          onClick={() => {
            act.settings('general')
          }}
        />
      )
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
        <SwitchLever state={state} leverKey={lever.key} act={act} />
      )
  }
}

interface GroupProps {
  label: string
  icon: LucideIcon
  counts: string
  /** The open group's list name. */
  list: string
  children: ReactNode
}

/** A heading closed to its one-line summary until tapped, over its list of rows. */
export function Group({ label, icon: Icon, counts, list, children }: GroupProps) {
  const [open, setOpen] = useState(false)
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="min-w-0 border-b border-border last:border-b-0">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          aria-label={`${label}, ${counts}`}
          className="focus-ring-inset flex w-full min-w-0 items-center gap-1.5 px-2.5 py-1.5 text-left pointer-coarse:min-h-11"
        >
          <ChevronRight className={cn('size-3.5 shrink-0', CHEVRON_TURN, open && 'rotate-90')} aria-hidden />
          <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="font-medium">{label}</span>
          <span className="min-w-0 truncate text-meta text-muted-foreground">{counts}</span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul aria-label={list} className="min-w-0 divide-y divide-border border-t border-border">
          {children}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}
