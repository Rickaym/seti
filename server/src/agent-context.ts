import { movedContext } from './agent-file/context.js'
import { connectionContext } from './connection-egress.js'
import { registerSetiToolSets } from './context-plan.js'
import { cpuPrompt } from './cpu-cap.js'
import { deskContext } from './desk-context.js'
import { deskTurnEnded } from './desk-submissions.js'
import { frictionContext } from './friction/context.js'
import { houseRulesContext } from './house-rules.js'
import { knowledgeContext } from './knowledge-index.js'
import { mcpOffContext } from './mcp-off-context.js'
import { memoryPrompt } from './memory-cap.js'
import { modContextPrompt } from './mods/ops/context.js'
import { questionsContext } from './question-guidance.js'
import { reachContext, reachCountContext } from './reach-prompt.js'
import { onTurnEnd } from './runner.js'
import { sandboxPrompt } from './sandbox-prompt.js'
import { registerContextProvider } from './session-options.js'
import { importedContext } from './sessions.js'
import { contextPackPrompt, userPackPrompt, workspaceContext } from './seti-guide.js'
import { leanToolsContext, setiToolSets, setiToolsContext } from './seti-tools/server.js'
import { slackClientContext } from './slack-client-context.js'
import { storageContext } from './storage-context.js'
import { taskFolderContext } from './task-location.js'

/**
 * Seti's instructions for every agent, in the order the agent reads them, and the desk queue
 * whose turns those instructions frame. On a small model window the trimmed ones shrink lowest
 * trim first (RT-18); those without a trim always stay.
 */
export function registerAgentContext(): void {
  registerContextProvider(movedContext)
  registerContextProvider(workspaceContext)
  registerContextProvider(contextPackPrompt, { trim: 3, lean: userPackPrompt })
  registerContextProvider(taskFolderContext)
  registerContextProvider(importedContext, { trim: 2 })
  registerContextProvider(sandboxPrompt)
  registerContextProvider(reachContext, { trim: 0, lean: reachCountContext })
  registerContextProvider(connectionContext)
  registerContextProvider(memoryPrompt, { trim: 5 })
  registerContextProvider(cpuPrompt, { trim: 5 })
  registerContextProvider(storageContext, { trim: 0 })
  registerContextProvider(setiToolsContext, { trim: 0, lean: leanToolsContext })
  registerContextProvider(mcpOffContext, { trim: 4 })
  registerContextProvider(slackClientContext, { trim: 4 })
  registerContextProvider(knowledgeContext, { trim: 1 })
  registerContextProvider(frictionContext, { trim: 0 })
  registerContextProvider(houseRulesContext)
  registerContextProvider(questionsContext)
  registerContextProvider(deskContext)
  onTurnEnd(deskTurnEnded)
  registerContextProvider(modContextPrompt, { trim: 2 })
  registerSetiToolSets(setiToolSets)
}
