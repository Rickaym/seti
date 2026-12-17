import type { TerminalRef } from '@seti/shared'
import { EllipsisVertical, FileCog, Pencil, RotateCcw, Search, Type } from 'lucide-react'
import { useState, type ComponentType } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ModTerminalActions } from '@/mods/ModTerminalActions'
import { setLayoutActive, useLayouts } from '@/panels/tasks/agents-layouts'
import { AgentTerminalDialog } from '@/panels/terminal/AgentTerminalDialog'
import { TerminalFontDialog } from '@/panels/terminal/TerminalFontDialog'

const ICON = 'shrink-0 text-muted-foreground pointer-coarse:size-11 hover:text-foreground'

interface Action {
  label: string
  /** The icon button's tooltip. */
  hint: string
  icon: ComponentType<{ className?: string }>
  run: () => void
}

function ActionButton({ action }: { action: Action }) {
  const Icon = action.icon
  return (
    <Hint text={action.hint}>
      <Button variant="ghost" size="icon-sm" aria-label={action.hint} className={ICON} onClick={action.run}>
        <Icon />
      </Button>
    </Hint>
  )
}

/** What the shown terminal's actions do with it. */
interface ShownTerminalActions {
  find: () => void
  restart: () => void
  rename: () => void
}

interface TerminalActionsProps {
  terminal: TerminalRef
  /** A phone's bar, which folds Find and Restart into the menu to leave the tabs room. */
  narrow: boolean
  on: ShownTerminalActions
}

/**
 * The shown terminal's actions at the bar's end: mods' icons such as the runbook, Find and
 * Restart, then one menu with Rename, Font, Setup and a layout's Open in. On a phone Find and
 * Restart fold into the menu.
 */
export function TerminalActions({ terminal, narrow, on }: TerminalActionsProps) {
  const layouts = useLayouts(narrow).filter((layout) => layout.adoptTerminal !== undefined)
  const [fontOpen, setFontOpen] = useState(false)
  const [setupOpen, setSetupOpen] = useState(false)
  const shown: Action[] = [
    { label: 'Find', hint: 'Find in terminal output', icon: Search, run: on.find },
    { label: 'Restart', hint: 'Restart terminal', icon: RotateCcw, run: on.restart },
  ]
  const folded: Action[] = [
    ...(narrow ? shown : []),
    { label: 'Rename', hint: 'Rename terminal', icon: Pencil, run: on.rename },
    {
      label: 'Font',
      hint: 'Terminal font on this device',
      icon: Type,
      run: () => {
        setFontOpen(true)
      },
    },
    {
      label: 'Setup',
      hint: "Aliases and folders for agents' terminals",
      icon: FileCog,
      run: () => {
        setSetupOpen(true)
      },
    },
    ...layouts.map((layout) => ({
      label: `Open in ${layout.title.toLowerCase()}`,
      hint: `Move to the ${layout.title.toLowerCase()}; the shell keeps running`,
      icon: layout.icon,
      run: () => {
        setLayoutActive(layout, true)
        layout.adoptTerminal?.(terminal)
      },
    })),
  ]
  return (
    <div className="ml-auto flex shrink-0 items-center gap-0.5">
      <ModTerminalActions terminal={terminal.id} />
      {!narrow && shown.map((action) => <ActionButton key={action.label} action={action} />)}
      <DropdownMenu modal={false}>
        <Hint text="More terminal actions">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="More terminal actions" className={ICON}>
              <EllipsisVertical />
            </Button>
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
          }}
        >
          {folded.map(({ label, icon: Icon, run }) => (
            <DropdownMenuItem key={label} onSelect={run}>
              <Icon />
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <TerminalFontDialog open={fontOpen} onOpenChange={setFontOpen} />
      <AgentTerminalDialog open={setupOpen} onOpenChange={setSetupOpen} />
    </div>
  )
}
