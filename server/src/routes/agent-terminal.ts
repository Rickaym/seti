import { terminalAliasesInput, terminalFoldersInput, type TerminalAliases, type TerminalFolders } from '@seti/shared'
import { Hono } from 'hono'
import {
  readTerminalAliases,
  readTerminalFolders,
  saveTerminalAliases,
  saveTerminalFolders,
} from '../agent-terminal-files.js'
import { checkFolder, describeFolders } from '../agent-terminal-folders.js'
import { checkedFolders, folderWorld } from '../agent-terminal-shell.js'
import { audit } from '../audit.js'
import { userAtSeti } from '../ea-guard.js'
import { HttpError, ok, validJson } from '../http.js'
import { credentialFindings } from '../scrub.js'

const shownAliases = (text: string): TerminalAliases => ({
  text,
  size: Buffer.byteLength(text),
  findings: credentialFindings(text),
})

async function shownFolders(): Promise<TerminalFolders> {
  const { world, checks } = await checkedFolders()
  return { folders: await describeFolders(checks, world.ctx.home), unsandboxed_agents: world.unsandboxed }
}

const kb = (size: number) => `${(size / 1024).toFixed(1)} KB`

/**
 * The user's setup for the terminals they open in sandboxed agents, under /api/agent-terminal: a
 * file of aliases and the folders of their own shown read-only. Both are code and configuration
 * that run in the user's shell, so only the user reads or changes them: the EA, agents, mods and
 * paired devices are refused. A change is audited with the file's size or the folders' paths,
 * never the file's text.
 */
export const agentTerminalRoutes = new Hono()
  .use(
    '/*',
    userAtSeti("read or change the setup of agents' terminals", "Only the user sets up agents' terminals, in Seti"),
  )
  .get('/aliases', (c) => ok(c, shownAliases(readTerminalAliases())))
  .put('/aliases', validJson(terminalAliasesInput), async (c) => {
    const before = readTerminalAliases()
    const size = saveTerminalAliases(c.req.valid('json').text)
    const after = readTerminalAliases()
    if (after !== before) {
      await audit.record({
        actor: 'user',
        kind: 'system.terminal_aliases_changed',
        subject_type: 'system',
        summary:
          size === 0
            ? "Cleared the aliases of agents' terminals"
            : `Changed the aliases of agents' terminals (${kb(size)})`,
        detail: { size, previous_size: Buffer.byteLength(before) },
      })
    }
    return ok(c, shownAliases(after))
  })
  .get('/folders', async (c) => ok(c, await shownFolders()))
  .put('/folders', validJson(terminalFoldersInput), async (c) => {
    const { paths } = c.req.valid('json')
    const world = await folderWorld()
    const refused = paths.map((given) => checkFolder(given, world)).find((check) => check.problem !== null)
    if (refused !== undefined) {
      throw new HttpError(400, `${refused.given} ${refused.problem ?? ''}`)
    }
    const before = readTerminalFolders()
    saveTerminalFolders(paths)
    if (JSON.stringify(before) !== JSON.stringify(paths)) {
      await audit.record({
        actor: 'user',
        kind: 'system.terminal_folders_changed',
        subject_type: 'system',
        summary: `Set the folders agents' terminals show: ${paths.length === 0 ? 'none' : paths.join(', ')}`,
        detail: { paths, previous: before },
      })
    }
    return ok(c, await shownFolders())
  })
