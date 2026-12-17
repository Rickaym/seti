import fs from 'node:fs'
import path from 'node:path'
import type { QuestionSecret, Task } from '@seti/shared'
import { agentPathsOnDisk } from './agent-paths.js'
import { HttpError } from './http.js'
import { fileTakenText } from './secret-delivery.js'

/**
 * The secret as the user saves it: under the name the user chose on a first ask, else as asked.
 * An ask for a new value keeps its name, and a secret file the agent already has under the name
 * is refused here; the secret store refuses a taken variable where it creates the connection.
 */
export function savedAs(task: Task, secret: QuestionSecret, name: string | undefined): QuestionSecret {
  if (name === undefined || name === secret.name) {
    return secret
  }
  if (secret.reason !== undefined) {
    throw new HttpError(409, `A new value keeps the name ${secret.name}`)
  }
  const file = path.join(agentPathsOnDisk(task.id).secrets, name)
  if (secret.delivery === 'file' && fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined) {
    throw new HttpError(409, fileTakenText(name))
  }
  return { ...secret, name }
}

/** What the agent's call says first when the user saved the secret under another name. */
export const renamedText = (asked: string, saved: string): string =>
  `The user named it ${saved} instead of ${asked}, so use ${saved} from now on; ${asked} was not set.`
