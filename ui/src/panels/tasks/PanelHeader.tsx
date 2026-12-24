import { Maximize2, Minimize2, ChevronLeft, Cpu, GitBranch, FolderOpen, SquareTerminal, X } from 'lucide-react'
import type { KeyboardEvent } from 'react'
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
  { tab: 'terminal', icon: SquareTerminal, keys: 'Control+`' },
  { tab: 'diff', icon: GitBranch },
  { tab: 'files', icon: FolderOpen },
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

/** Show labels when the panel has room. Keep counts available at every width. */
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
              className={cn(
                TAB,
                '@min-[26rem]/tools:h-10 @min-[26rem]/tools:rounded-none @min-[26rem]/tools:aria-selected:ring-0 @min-[26rem]/tools:aria-selected:shadow-[inset_0_-2px_0_var(--primary)]',
                tab !== 'processes' && '@min-[26rem]/tools:w-auto @min-[26rem]/tools:gap-1.5 @min-[26rem]/tools:px-3',
              )}
              onKeyDown={moveFocus}
              onClick={() => {
                panel.select(tab)
              }}
            >
              <Icon aria-hidden />
              {tab !== 'processes' && (
                <span className="hidden text-ui font-medium capitalize @min-[26rem]/tools:inline">{tab}</span>
              )}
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
  wide: boolean
  toggle: () => void
  className?: string | undefined
}

export function PanelHeader({ panel, counts, wide, toggle, className }: PanelHeaderProps) {
  const label = wide ? 'Restore panel width' : 'Expand panel'
  return (
    <div
      data-slot="panel-header"
      className={cn(
        '@container/tools flex h-12 shrink-0 items-center gap-1 border-b border-border px-2 dense:h-10',
        className,
      )}
    >
      <ViewSwitcher panel={panel} counts={counts} />
      <div className="ml-auto flex items-center">
        <Hint text={label}>
          <Button variant="ghost" size="icon-sm" aria-label={label} onClick={toggle}>
            {wide ? <Minimize2 /> : <Maximize2 />}
          </Button>
        </Hint>
        <CloseButton label="Close panel" onClose={panel.close} />
      </div>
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
