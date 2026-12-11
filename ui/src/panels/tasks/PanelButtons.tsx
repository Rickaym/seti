import { FolderOpen, Terminal } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { ProcessesButton } from '@/panels/processes/ProcessesPanel'
import type { AgentProcessesState } from '@/panels/processes/useAgentProcesses'
import type { AgentPanel, PanelTab } from '@/panels/tasks/agent-panel'

const PRESSED = 'gap-1.5 aria-pressed:bg-card aria-pressed:ring-1 aria-pressed:ring-border'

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
        size="sm"
        aria-pressed={panel.shown === tab}
        className={PRESSED}
        onClick={() => {
          panel.toggle(tab)
        }}
      >
        <Icon />
        {label}
      </Button>
    </Hint>
  )
}

/** The Calm header's way into the right panel: Processes with its count, Files and Terminal. */
export function PanelButtons({ panel, processes }: { panel: AgentPanel; processes: AgentProcessesState }) {
  return (
    <>
      <ProcessesButton
        processes={{
          ...processes,
          open: panel.shown === 'processes',
          setOpen: () => {
            panel.toggle('processes')
          },
        }}
      />
      <PanelButton
        panel={panel}
        tab="files"
        label="Files"
        icon={FolderOpen}
        hint="Files: what the agent wrote, PDFs to read and notes to edit together"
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
