import { Plus, Terminal } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useCommands } from '@/components/palette/useCommands'
import { isTerminalShortcut, TERMINAL_SHORTCUT } from './terminal-shortcut'
import { useOpenTerminal } from './useOpenTerminal'

/** Ctrl+` and the palette do what the terminal button does, from anywhere. */
export function TerminalCommands(): null {
  const open = useOpenTerminal()
  const latest = useRef(open)
  useEffect(() => {
    latest.current = open
  })
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (isTerminalShortcut(event) && !event.defaultPrevented) {
        event.preventDefault()
        if (!event.repeat) {
          void latest.current()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])
  useCommands([
    {
      id: 'terminal.open',
      title: 'Terminal',
      icon: Terminal,
      group: 'General',
      keywords: 'shell console bash open',
      shortcut: TERMINAL_SHORTCUT,
      run: () => {
        void open()
      },
    },
    {
      id: 'terminal.new',
      title: 'New terminal',
      icon: Plus,
      group: 'General',
      keywords: 'shell console bash tab',
      run: () => {
        void open(true)
      },
    },
  ])
  return null
}
