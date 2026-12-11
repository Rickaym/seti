import { FileDiff, FolderOpen, Terminal } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import type { AgentPanel, PanelTab } from '@/panels/tasks/agent-panel'

const TOOL =
  'h-8 gap-1.5 rounded-[9px] px-2.5 text-[13px] font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground'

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
        aria-label={label}
        aria-pressed={panel.shown === tab}
        className={TOOL}
        onClick={() => {
          panel.toggle(tab)
        }}
      >
        <Icon />
        <span className="@max-[44rem]/agent:hidden">{label}</span>
      </Button>
    </Hint>
  )
}

/** The Calm header's way into the right panel: Files, Diff and Terminal; Processes is a tab there. */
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
        icon={Terminal}
        hint="Terminals in the agent's folder"
      />
    </>
  )
}
