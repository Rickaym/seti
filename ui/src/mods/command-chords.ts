import { MOD_TASK_ARG, modScoped, type Disposer, type ModCommand, type ModManifest } from '@seti/shared'
import { parseHash } from '@/lib/route'
import { agentLacks } from './agent-needs'
import { commandContext, runModCommand, uiCommands } from './commands'
import { parseModChord, registerModChord } from './mod-chords'

/** True while focus is in a home-folder terminal, which runs for the user and for no agent. */
const inHomeTerminal = (): boolean => (document.activeElement?.closest('[data-terminal-place="home"]') ?? null) !== null

/** The agent the page shows, which a chord's command acts on; null elsewhere or in a home shell. */
function shownAgent(): string | null {
  const route = parseHash()
  const agentPage = route.section === 'agents' && route.terminal === null && route.id !== 'new'
  return agentPage && !inHomeTerminal() ? route.id : null
}

/** Runs the command its chord names, where its `when` allows and it has the agent it needs. */
function runByChord(manifest: ModManifest, command: ModCommand): void {
  const agent = shownAgent()
  const context = commandContext(agent)
  if (
    agentLacks(agent, command.needs) !== null ||
    uiCommands.get(modScoped(manifest.id, command.id))?.when?.(context) === false
  ) {
    return
  }
  const task = command.args[MOD_TASK_ARG]
  if (task !== undefined && !task.optional && agent === null) {
    return
  }
  const args = task !== undefined && agent !== null ? { [MOD_TASK_ARG]: agent } : {}
  void runModCommand(manifest, command, args, { agent })
}

/**
 * Binds the chords the manifest gives its commands; one Seti or another mod binds stops it. A
 * terminal bar command's chord works from inside a terminal too.
 */
export function registerCommandChords(manifest: ModManifest, track: (dispose: Disposer) => Disposer): void {
  for (const command of manifest.contributes.commands) {
    if (command.chord !== undefined) {
      track(
        registerModChord({
          key: modScoped(manifest.id, command.id),
          chord: parseModChord(command.chord),
          owner: manifest.name,
          terminal: command.for.includes('terminalBar'),
          run: () => {
            runByChord(manifest, command)
          },
        }),
      )
    }
  }
}
