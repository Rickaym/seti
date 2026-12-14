import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { TerminalBody } from './TerminalView'
import { keptTerminals } from './kept-terminals'
import { useTerminals } from './terminal-sources'
import type { ShellTarget } from './useTerminalSocket'

/** Renders every kept terminal view into its own element, wherever a slot has moved it. */
export function KeptTerminals() {
  const views = useSyncExternalStore(keptTerminals.subscribe, keptTerminals.views)
  const known = useTerminals()
  useEffect(() => {
    keptTerminals.prune()
  }, [known])
  return views.map(({ tab, container, shown, softKeys }) =>
    createPortal(
      <TerminalBody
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
