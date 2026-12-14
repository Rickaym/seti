import { FileDiff, FolderOpen, SquareTerminal } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import type { AgentPanel, PanelTab } from '@/panels/tasks/agent-panel'
import { TERMINAL_SHORTCUT } from '@/panels/terminal/terminal-shortcut'

interface PanelButtonProps {
  panel: AgentPanel
  tab: PanelTab
  label: string
  hint: string
  icon: typeof SquareTerminal
  keys?: string
}

function PanelButton({ panel, tab, label, hint, icon: Icon, keys }: PanelButtonProps) {
  return (
    <Hint text={hint}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        aria-pressed={panel.shown === tab}
        aria-keyshortcuts={keys}
        className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
        onClick={() => {
          panel.toggle(tab)
        }}
      >
        <Icon />
      </Button>
    </Hint>
  )
}

/**
 * The agent header's way into the drawer: Files, Diff and Terminal, always shown. Each is pressed
 * while the drawer shows its tab, and pressing it again closes the drawer.
 */
export function PanelButtons({ panel }: { panel: AgentPanel }) {
  return (
    <>
      <PanelButton
        panel={panel}
        tab="files"
        label="Files"
        icon={FolderOpen}
        hint="Files: what the agent wrote, PDFs to read and notes to edit together"
      />
      <PanelButton
        panel={panel}
        tab="diff"
        label="Diff"
        icon={FileDiff}
        hint="Diff: what the agent changed against its base branch"
      />
      <PanelButton
        panel={panel}
        tab="terminal"
        label="Terminal"
        icon={SquareTerminal}
        keys="Control+`"
        hint={`Terminal (${TERMINAL_SHORTCUT})`}
      />
    </>
  )
}
