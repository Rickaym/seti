import { ChevronLeft, Cpu, FileDiff, FolderOpen, SquareTerminal, X } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { PAGE_TITLE } from '@/components/CalmPageBar'
import { CountBadge } from '@/components/CountBadge'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { AgentPanel as Panel, PanelTab } from '@/panels/tasks/agent-panel'
import { stepTab, tabBadges, tabName, type TabCounts } from '@/panels/tasks/panel-tabs'
import { TERMINAL_SHORTCUT } from '@/panels/terminal/terminal-shortcut'

/** The selected view is a soft pill with an inner edge, so the row never clips it. */
const TAB =
  'focus-ring-inset relative inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors pointer-coarse:size-11 hover:text-foreground aria-selected:bg-card aria-selected:text-foreground aria-selected:ring-1 aria-selected:ring-border aria-selected:ring-inset [&_svg]:size-4'

/** On a touch screen the button is 44 px, so its badge sits nearer the icon. */
const BADGE_COARSE = 'pointer-coarse:top-1.5 pointer-coarse:right-1.5 pointer-coarse:translate-x-0'

const VIEWS: readonly { tab: PanelTab; icon: typeof FolderOpen; keys?: string }[] = [
  { tab: 'files', icon: FolderOpen },
  { tab: 'diff', icon: FileDiff },
  { tab: 'terminal', icon: SquareTerminal, keys: 'Control+`' },
  { tab: 'processes', icon: Cpu },
]

/** Arrows, Home and End move focus along the views; Enter or Space opens the focused one. */
function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const row = event.currentTarget.closest('[role="tablist"]')
  const tabs = row === null ? [] : [...row.querySelectorAll<HTMLElement>('[role="tab"]')]
  const to = stepTab(tabs.indexOf(event.currentTarget), event.key, tabs.length)
  if (to !== null) {
    event.preventDefault()
    tabs[to]?.focus()
  }
}

/** Files, Diff, Terminal and Processes as icons; Diff and Processes carry their counts. */
function ViewSwitcher({ panel, counts }: { panel: Panel; counts: TabCounts }) {
  return (
    <div role="tablist" aria-label="Panel tabs" className="flex shrink-0 items-center gap-0.5">
      {VIEWS.map(({ tab, icon: Icon, keys }) => {
        const name = tabName(tab, counts)
        return (
          <Hint key={tab} text={tab === 'terminal' ? `Terminal (${TERMINAL_SHORTCUT})` : name}>
            <button
              type="button"
              role="tab"
              aria-selected={panel.shown === tab}
              aria-label={name}
              aria-keyshortcuts={keys}
              className={TAB}
              onKeyDown={moveFocus}
              onClick={() => {
                panel.select(tab)
              }}
            >
              <Icon aria-hidden />
              {tabBadges(tab, counts).map(({ kind, count }) => (
                <CountBadge
                  key={kind}
                  aria-hidden
                  data-badge={kind}
                  className={cn(
                    BADGE_COARSE,
                    kind === 'count' ? 'bg-muted text-foreground' : 'top-auto bottom-0 bg-primary',
                  )}
                >
                  {count}
                </CountBadge>
              ))}
            </button>
          </Hint>
        )
      })}
    </div>
  )
}

export function CloseButton({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={label} className="ml-auto shrink-0" onClick={onClose}>
      <X />
    </Button>
  )
}

interface PanelHeaderProps {
  panel: Panel
  counts: TabCounts
  /** The shown view's own controls, such as the terminal's tabs; else the view's name shows. */
  lead?: ReactNode
  name: string
  className?: string | undefined
}

/** The panel's one header on a wide screen: the view's controls or name, then the views and Close. */
export function PanelHeader({ panel, counts, lead, name, className }: PanelHeaderProps) {
  return (
    <div
      data-slot="panel-header"
      className={cn(
        'flex h-12 shrink-0 items-center gap-1.5 border-b border-border pr-2.5 pl-3 dense:h-10',
        lead !== undefined && 'pl-2',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center">
        {lead ?? <span className="truncate text-sm font-medium">{name}</span>}
      </div>
      {lead !== undefined && <span aria-hidden className="h-5 w-px shrink-0 bg-border" />}
      <ViewSwitcher panel={panel} counts={counts} />
      <CloseButton label="Close panel" onClose={panel.close} />
    </div>
  )
}

interface PhoneBarProps {
  title: string
  what: string
  onClose: () => void
  /** The views to switch between, beside the title, while the panel shows one of them. */
  views?: { panel: Panel; counts: TabCounts } | undefined
  className?: string | undefined
}

/** The panel's head on a phone: Back, the agent and what it shows, then the views as icons. */
export function PhoneBar({ title, what, onClose, views, className }: PhoneBarProps) {
  return (
    <div
      data-slot="page-bar"
      className={cn('flex h-14 shrink-0 items-center gap-0.5 border-b border-border pr-2 pl-1', className)}
    >
      <Button variant="ghost" size="icon" className="size-11" aria-label="Back to the chat" onClick={onClose}>
        <ChevronLeft className="size-5" />
      </Button>
      <div className="flex min-w-0 flex-1 flex-col justify-center px-1">
        <p className={PAGE_TITLE}>{title}</p>
        <p className="truncate text-meta text-muted-foreground">{what}</p>
      </div>
      {views !== undefined && <ViewSwitcher panel={views.panel} counts={views.counts} />}
    </div>
  )
}
