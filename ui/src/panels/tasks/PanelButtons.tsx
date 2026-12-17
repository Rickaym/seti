import { FileDiff, FolderOpen, SquareTerminal } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { useTheme } from '@/components/theme/theme-context'
import { Button } from '@/components/ui/button'
import type { AgentPanel, PanelTab } from '@/panels/tasks/agent-panel'
import { TERMINAL_SHORTCUT } from '@/panels/terminal/terminal-shortcut'

const TABS: ReadonlySet<string> = new Set<PanelTab>(['files', 'diff', 'terminal', 'processes'])

interface PanelButtonProps {
  panel: AgentPanel
  tab: PanelTab
  label: string
  hint: string
  icon: typeof SquareTerminal
  keys?: string
}

/** The Classic look words each button, dropping the word where the header runs short of room. */
function PanelButton({ panel, tab, label, hint, icon: Icon, keys }: PanelButtonProps) {
  const worded = useTheme().look === 'classic'
  return (
    <Hint text={hint}>
      <Button
        variant="ghost"
        size={worded ? 'sm' : 'icon-sm'}
        aria-label={label}
        aria-pressed={panel.shown === tab}
        aria-keyshortcuts={keys}
        className="text-muted-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
        onClick={() => {
          panel.toggle(tab)
        }}
      >
        <Icon />
        {worded && <span className="@max-[60rem]/agent:hidden">{label}</span>}
      </Button>
    </Hint>
  )
}

/**
 * The agent header's way into the drawer: Files, Diff and Terminal. While the drawer shows its
 * tabs they stand in for Files and Diff; Terminal always stays, pressed while its tab shows, and
 * pressing it again closes the drawer.
 */
export function PanelButtons({ panel }: { panel: AgentPanel }) {
  const tabbed = panel.shown !== null && TABS.has(panel.shown)
  return (
    <>
      {!tabbed && (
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
        </>
      )}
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
