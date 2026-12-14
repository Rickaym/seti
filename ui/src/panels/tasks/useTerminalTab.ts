import type { Task } from '@seti/shared'
import { SquareTerminal } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { useCommands } from '@/components/palette/useCommands'
import type { AgentPanel } from '@/panels/tasks/agent-panel'
import { isTerminalShortcut, TERMINAL_SHORTCUT } from '@/panels/terminal/terminal-shortcut'

/** Ctrl+` opens and closes the open agent's Terminal tab; the palette's Terminal opens it. */
export function useTerminalTab(task: Pick<Task, 'id' | 'title'>, panel: AgentPanel | null): void {
  const latest = useRef(panel)
  useLayoutEffect(() => {
    latest.current = panel
  })
  const on = panel !== null
  useEffect(() => {
    if (!on) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTerminalShortcut(event) && !event.defaultPrevented) {
        event.preventDefault()
        if (!event.repeat) {
          latest.current?.toggle('terminal')
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [on])
  useCommands([
    {
      id: 'terminal.open',
      title: 'Terminal',
      detail: task.title,
      icon: SquareTerminal,
      group: 'Current agent',
      keywords: 'shell console bash open',
      shortcut: TERMINAL_SHORTCUT,
      when: (context) => on && context.agent?.id === task.id,
      run: () => {
        latest.current?.select('terminal')
      },
    },
  ])
}
