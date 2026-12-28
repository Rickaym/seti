import { answerIfAway, askKey } from './away-answers.js'
import { signInMessage } from './mcp-stand-in.js'
import { setStall } from './task-blocked.js'

/** Asks the user to sign in to the server, or shelves the sign-in while they are away. */
export async function signInNeeded(taskId: string, server: string): Promise<string> {
  const what = `Sign in to the ${server} MCP server`
  const shelved = await answerIfAway(taskId, { outcome: 'shelved', key: askKey('sign_in', server), what })
  if (shelved === null) {
    await setStall(taskId, 'mcp', `${what} in Seti`)
  }
  return shelved === null ? signInMessage(server) : `${signInMessage(server)} ${shelved}`
}
