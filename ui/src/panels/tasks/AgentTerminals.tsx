import type { Task } from '@seti/shared'
import { Plus, Terminal as TerminalIcon, X } from 'lucide-react'
import { useEffect, useEffectEvent, useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { TerminalView } from '@/panels/terminal/TerminalView'
import { closeTerminal, newTerminal, refreshTerminalSources, useTerminals } from '@/panels/terminal/terminal-sources'
import { terminalStore } from '@/panels/terminal/terminal-store'

const SUB_TAB =
  'inline-flex h-7 max-w-44 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground aria-selected:bg-accent aria-selected:text-foreground aria-selected:ring-1 aria-selected:ring-border [&_svg]:size-3.5'

interface AgentTerminalsProps {
  task: Pick<Task, 'id' | 'title'>
  /** Bumps each time the Terminal tab is picked; with no terminal yet it starts one. */
  ask: number
  narrow: boolean
}

/** The terminals opened in the agent's folder as sub-tabs, with the picked one's shell below. */
export function AgentTerminals({ task, ask, narrow }: AgentTerminalsProps) {
  const mine = useTerminals()
    .map(({ terminal }) => terminal)
    .filter((terminal) => terminal.task === task.id)
  const [picked, setPicked] = useState<string | null>(null)
  const current = mine.find((terminal) => terminal.id === picked) ?? mine.at(-1) ?? null
  const start = () => {
    const terminal = newTerminal({ taskId: task.id, name: task.title })
    if (terminal !== null) {
      setPicked(terminal.id)
    }
  }
  const startWhenNone = useEffectEvent(() => {
    if (current === null) {
      start()
    }
  })
  useEffect(() => {
    if (ask > 0) {
      void refreshTerminalSources().then(startWhenNone)
    }
  }, [ask])
  const currentId = current?.id
  useEffect(() => {
    if (currentId !== undefined) {
      terminalStore.touch(currentId)
    }
  }, [currentId])
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-3 py-2">
        <div role="tablist" aria-label="Terminals" className="flex min-w-0 items-center gap-1">
          {mine.map((terminal) => (
            <button
              key={terminal.id}
              type="button"
              role="tab"
              aria-selected={terminal.id === current?.id}
              className={SUB_TAB}
              title={terminal.name}
              onClick={() => {
                setPicked(terminal.id)
              }}
            >
              <TerminalIcon aria-hidden />
              <span className="truncate">{terminal.name}</span>
            </button>
          ))}
        </div>
        <Button variant="ghost" size="sm" className="h-7 shrink-0 gap-1 px-2 text-xs" onClick={start}>
          <Plus />
          New
        </Button>
        {current !== null && (
          <Hint text="Close and end the shell">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Close terminal"
              className="ml-auto shrink-0"
              onClick={() => {
                closeTerminal(current.id)
              }}
            >
              <X />
            </Button>
          </Hint>
        )}
      </div>
      <div className={cn('relative min-h-0 flex-1', current === null && 'hidden')}>
        {current !== null && (
          <TerminalView key={current.id} tab={{ id: current.id, taskId: task.id }} active softKeys={narrow} />
        )}
      </div>
      {current === null && (
        <p className="p-4 text-sm text-muted-foreground">No terminal is open in this agent's folder.</p>
      )}
    </div>
  )
}
