import { modScoped, type ModCommand, type ModInfo } from '@seti/shared'
import { Puzzle } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { Hint } from '@/components/Hint'
import { chordLabel } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import { commandContext, runModCommand, uiCommands } from '@/mods/commands'
import { parseModChord } from '@/mods/mod-chords'

const shortcutOf = (command: ModCommand) =>
  command.chord === undefined ? null : chordLabel(parseModChord(command.chord))

/**
 * The commands a running mod offers on its page and its row in the list, such as New drawing, as
 * how to start using it; `compact` shows each as an icon, its name and keys in the hint.
 */
export function ModStart({ mod, compact = false }: { mod: ModInfo; compact?: boolean }) {
  const ui = useSyncExternalStore(uiCommands.subscribe, uiCommands.list)
  const entryOf = (command: ModCommand) => ui.find((entry) => entry.key === modScoped(mod.id, command.id))
  const commands = (mod.manifest?.contributes.commands ?? []).filter(
    (command) => command.for.includes('modPage') && entryOf(command)?.when?.(commandContext(null)) !== false,
  )
  if (!mod.running || commands.length === 0) {
    return null
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {commands.map((command) => {
        const Icon = entryOf(command)?.icon ?? Puzzle
        const keys = shortcutOf(command)
        const run = () => void runModCommand(mod, command, {}, { agent: null })
        return compact ? (
          <Hint key={command.id} text={keys === null ? command.title : `${command.title} (${keys})`}>
            <Button variant="outline" size="icon-sm" aria-label={command.title} onClick={run}>
              <Icon />
            </Button>
          </Hint>
        ) : (
          <span key={command.id} className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={run}>
              <Icon />
              {command.title}
            </Button>
            {keys !== null && <kbd className="text-xs text-muted-foreground">{keys}</kbd>}
          </span>
        )
      })}
    </div>
  )
}
