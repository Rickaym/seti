import { FileDiff, FolderOpen, Terminal } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import type { AgentPanel, PanelTab } from '@/panels/tasks/agent-panel'

const TABS: ReadonlySet<string> = new Set<PanelTab>(['files', 'diff', 'terminal', 'processes'])

interface PanelButtonProps {
  panel: AgentPanel
  tab: PanelTab
  label: string
  hint: string
  icon: typeof Terminal
}

function PanelButton({ panel, tab, label, hint, icon: Icon }: PanelButtonProps) {
  return (
    <Hint text={hint}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        className="text-muted-foreground"
        onClick={() => {
          panel.select(tab)
        }}
      >
        <Icon />
      </Button>
    </Hint>
  )
}

/**
 * The agent header's way into the right panel: Files, Diff and Terminal as icons; Processes is a
 * tab there. While the panel shows its tabs, they stand in for these.
 */
export function PanelButtons({ panel }: { panel: AgentPanel }) {
  if (panel.shown !== null && TABS.has(panel.shown)) {
    return null
  }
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
        icon={Terminal}
        hint="Terminals in the agent's folder"
      />
    </>
  )
}
