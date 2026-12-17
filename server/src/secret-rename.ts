import fs from 'node:fs'
import path from 'node:path'
import type { QuestionSecret, Task } from '@seti/shared'
import { agentPathsOnDisk } from './agent-paths.js'
import { HttpError } from './http.js'
import { connectionRows } from './store/connections.js'

/** Refuses a name another connection or secret file of the agent already has; nothing is stored. */
async function refuseTaken(task: Task, secret: QuestionSecret, name: string): Promise<void> {
  if (secret.delivery === 'file') {
    const file = path.join(agentPathsOnDisk(task.id).secrets, name)
    if (fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined) {
      throw new HttpError(409, `The agent already has a secret named ${name}; pick another name`)
    }
    return
  }
  const taken = await connectionRows.envTaken(name, null)
  if (taken !== null) {
    throw new HttpError(409, `The connection ${taken} already uses ${name}; pick another name`)
  }
}

/**
 * The secret as the user saves it: under the name the user chose on a first ask, else as asked.
 * An ask for a new value keeps its name, and a name already in use is refused before any store.
 */
export async function savedAs(task: Task, secret: QuestionSecret, name: string | undefined): Promise<QuestionSecret> {
  if (name === undefined || name === secret.name) {
    return secret
  }
  if (secret.reason !== undefined) {
    throw new HttpError(409, `A new value keeps the name ${secret.name}`)
  }
  await refuseTaken(task, secret, name)
  return { ...secret, name }
}

/** What the agent's call says first when the user saved the secret under another name. */
export const renamedText = (asked: string, saved: string): string =>
  `The user named it ${saved} instead of ${asked}, so use ${saved} from now on; ${asked} was not set.`
