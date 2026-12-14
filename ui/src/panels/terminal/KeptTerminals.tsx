import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useTasks } from '@/hooks/useTasks'
import { TerminalBody } from './TerminalView'
import { keptTerminals } from './kept-terminals'
import { useTerminals } from './terminal-sources'
import { terminalStore } from './terminal-store'
import type { ShellTarget } from './useTerminalSocket'

/**
 * Renders every kept terminal view into its own element, wherever a slot has moved it, and
 * forgets the terminals of agents archived or deleted, whose shells ended with them.
 */
export function KeptTerminals() {
  const views = useSyncExternalStore(keptTerminals.subscribe, keptTerminals.views)
  const known = useTerminals()
  const { tasks, loaded } = useTasks()
  useEffect(() => {
    if (loaded) {
      terminalStore.keepAgents(new Set(tasks.map((task) => task.id)))
    }
  }, [tasks, loaded])
  useEffect(() => {
    keptTerminals.prune()
  }, [known])
  return views.map(({ tab, container, shown, softKeys, run }) =>
    createPortal(
      <TerminalBody
        key={run}
        tab={tab}
        active={shown}
        softKeys={softKeys}
        onReady={(where) => {
          keptTerminals.setWhere(tab.id, where)
        }}
      />,
      container,
      tab.id,
    ),
  )
}

interface KeptTerminalViewProps {
  tab: ShellTarget
  softKeys: boolean
}

/** Shows a terminal's kept view here, so it survives this slot and appears in the next at once. */
export function KeptTerminalView({ tab, softKeys }: KeptTerminalViewProps) {
  const slot = useRef<HTMLDivElement>(null)
  const { id, taskId } = tab
  useLayoutEffect(() => {
    const element = slot.current
    return element === null ? undefined : keptTerminals.claim({ id, taskId }, element)
  }, [id, taskId])
  useLayoutEffect(() => {
    keptTerminals.setSoftKeys(id, softKeys)
  }, [id, softKeys])
  return <div ref={slot} className="size-full" />
}
