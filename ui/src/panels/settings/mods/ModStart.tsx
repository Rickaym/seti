import { modScoped, type ModCommand, type ModInfo } from '@seti/shared'
import { Puzzle } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { Hint } from '@/components/Hint'
import { chordLabel } from '@/components/shortcuts/chords'
import { Button } from '@/components/ui/button'
import { navigate } from '@/lib/route'
import { sectionRegistry, type SidebarItem } from '@/lib/sections'
import { commandContext, runModCommand, uiCommands } from '@/mods/commands'
import { parseModChord } from '@/mods/mod-chords'

const shortcutOf = (command: ModCommand) =>
  command.chord === undefined ? null : chordLabel(parseModChord(command.chord))

/** The sections the mod adds that are registered now, such as Dreams. */
function useModSections(mod: ModInfo): SidebarItem[] {
  const sections = useSyncExternalStore(sectionRegistry.subscribe, sectionRegistry.list)
  const views = (mod.manifest?.contributes.views ?? []).filter((view) => view.where === 'section')
  return sections.filter((item) => views.some((view) => modScoped(mod.id, view.id) === item.key))
}

function OpenSection({ item }: { item: SidebarItem }) {
  const Icon = item.icon
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => {
        navigate(item.key)
      }}
    >
      <Icon />
      Open {item.label}
    </Button>
  )
}

/**
 * The commands a running mod offers on its page and its row in the list, such as New drawing, as
 * how to start using it; `compact` shows each as an icon, its name and keys in the hint. Its page
 * also opens each section it adds, such as Dreams.
 */
export function ModStart({ mod, compact = false }: { mod: ModInfo; compact?: boolean }) {
  const ui = useSyncExternalStore(uiCommands.subscribe, uiCommands.list)
  const entryOf = (command: ModCommand) => ui.find((entry) => entry.key === modScoped(mod.id, command.id))
  const commands = (mod.manifest?.contributes.commands ?? []).filter(
    (command) => command.for.includes('modPage') && entryOf(command)?.when?.(commandContext(null)) !== false,
  )
  const registered = useModSections(mod)
  const sections = compact ? [] : registered
  if (!mod.running || commands.length + sections.length === 0) {
    return null
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {sections.map((item) => (
        <OpenSection key={item.key} item={item} />
      ))}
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
