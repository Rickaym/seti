import { modScoped, type ModCommand, type ModInfo } from '@seti/shared'
import { Puzzle } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { Hint } from '@/components/Hint'
import { chordAria, chordLabel } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import { useMods } from '@/hooks/useMods'
import { chooseTerminal, focusTerminal } from '@/panels/terminal/terminal-paste'
import { commandContext, runModCommand, uiCommands } from './commands'
import { parseModChord } from './mod-chords'

/** The commands running mods put in a terminal's bar, by mod and command. */
const barCommands = (mods: readonly ModInfo[]) =>
  mods.flatMap((mod) =>
    mod.running
      ? (mod.manifest?.contributes.commands ?? [])
          .filter((command) => command.for.includes('terminalBar'))
          .map((command) => ({ mod, command }))
      : [],
  )

interface BarProps {
  terminal: string
  /** The smaller icons of a panel's header, as in the grid. */
  compact?: boolean
}

function BarAction({ mod, command, terminal, compact = false }: BarProps & { mod: ModInfo; command: ModCommand }) {
  const ui = useSyncExternalStore(uiCommands.subscribe, () => uiCommands.get(modScoped(mod.id, command.id)))
  const context = commandContext(null)
  if (ui?.when?.(context) === false) {
    return null
  }
  const Icon = ui?.icon ?? Puzzle
  const title = ui?.title?.(context) ?? command.title
  const chord = command.chord === undefined ? null : parseModChord(command.chord)
  return (
    <Hint text={chord === null ? title : `${title} (${chordLabel(chord)})`}>
      <Button
        variant="ghost"
        size={compact ? 'icon-xs' : 'icon-sm'}
        className={compact ? undefined : 'pointer-coarse:size-11'}
        aria-label={title}
        {...(chord === null ? {} : { 'aria-keyshortcuts': chordAria(chord) })}
        onClick={() => {
          chooseTerminal(terminal)
          focusTerminal(terminal)
          void runModCommand(mod, command, {}, { agent: null })
        }}
      >
        <Icon />
      </Button>
    </Hint>
  )
}

/** Icons running mods add to a terminal's bar, alone or in a panel, each run for that terminal. */
export function ModTerminalActions({ terminal, compact }: BarProps) {
  const mods = useMods().data?.mods ?? []
  return barCommands(mods).map(({ mod, command }) => (
    <BarAction
      key={modScoped(mod.id, command.id)}
      mod={mod}
      command={command}
      terminal={terminal}
      {...(compact === undefined ? {} : { compact })}
    />
  ))
}
