import { MOD_TASK_ARG, modScoped, type ModInfo } from '@seti/shared'
import { Puzzle } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { chordLabel } from '@/components/shortcuts/chords'
import { useMods } from '@/hooks/useMods'
import type { AgentAction } from '@/panels/tasks/agent-actions'
import { useAgentLacks } from './agent-needs'
import { commandContext, runModCommand, uiCommands } from './commands'
import { parseModChord } from './mod-chords'

/** The commands running mods put in an agent's header, by mod and command. */
export const headerCommands = (mods: readonly ModInfo[]) =>
  mods.flatMap((mod) =>
    mod.running
      ? (mod.manifest?.contributes.commands ?? [])
          .filter((command) => command.for.includes('agentHeader'))
          .map((command) => ({ mod, command }))
      : [],
  )

/** The same commands as rows of the Calm header's More menu, each run on that agent. */
export function useModHeaderActions(agent: string): AgentAction[] {
  const mods = useMods().data?.mods ?? []
  const ui = useSyncExternalStore(uiCommands.subscribe, uiCommands.list)
  const lacks = useAgentLacks()
  const context = commandContext(agent)
  const byKey = new Map(ui.map((entry) => [entry.key, entry]))
  return headerCommands(mods).flatMap(({ mod, command }): AgentAction[] => {
    const entry = byKey.get(modScoped(mod.id, command.id))
    if (lacks(agent, command.needs) !== null || entry?.when?.(context) === false) {
      return []
    }
    const chord = command.chord === undefined ? null : parseModChord(command.chord)
    const row: AgentAction = {
      label: entry?.title?.(context) ?? command.title,
      icon: entry?.icon ?? Puzzle,
      onSelect: () => {
        void runModCommand(mod, command, { [MOD_TASK_ARG]: agent }, { agent })
      },
    }
    return [chord === null ? row : { ...row, shortcut: chordLabel(chord) }]
  })
}
