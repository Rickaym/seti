import fs from 'node:fs'
import path from 'node:path'
import type { QuestionSecret, Task } from '@seti/shared'
import { agentPathsOnDisk } from './agent-paths.js'
import { HttpError } from './http.js'
import { placeKeyRequest } from './key-requests.js'
import { gitCheckoutAbove, writePrivateFile } from './private-file.js'
import { liveVariableText } from './sandbox-env-file.js'
import { connectionRows } from './store/connections.js'

/** Makes the secrets folder mode 700, refusing a symlink or a file in its place. */
function ensureSecretsDir(taskId: string): string {
  const dir = agentPathsOnDisk(taskId).secrets
  fs.mkdirSync(path.dirname(dir), { recursive: true, mode: 0o700 })
  const stat = fs.lstatSync(dir, { throwIfNoEntry: false })
  if (stat === undefined) {
    fs.mkdirSync(dir, { mode: 0o700 })
  } else if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new HttpError(409, `${dir} is not a plain folder, so Seti wrote no secret there`)
  }
  fs.chmodSync(dir, 0o700)
  return dir
}

/** The refusal of a file name the user chose that the agent already has a secret under. */
export const fileTakenText = (name: string) => `The agent already has a secret named ${name}; pick another name`

const exists = (e: unknown) => e instanceof Error && 'code' in e && e.code === 'EEXIST'

/**
 * Writes the value to the agent's secrets folder, mode 600 in a folder of mode 700, through a
 * new temporary file renamed over the old one, so a reader never sees half a value. Returns the
 * file's path; refuses a workspace inside a git checkout, where the file could be committed. A
 * name the user chose (`fresh`) is created only where nothing has it yet.
 */
export function writeSecretFile(taskId: string, name: string, value: string, fresh = false): string {
  const checkout = gitCheckoutAbove(agentPathsOnDisk(taskId).files)
  if (checkout !== null) {
    throw new HttpError(409, `The agent's workspace is inside the git checkout ${checkout}; Seti wrote no secret there`)
  }
  try {
    return writePrivateFile(ensureSecretsDir(taskId), name, value, fresh)
  } catch (e) {
    throw fresh && exists(e) ? new HttpError(409, fileTakenText(name)) : e
  }
}

/** Why the secret store cannot take the secret for these hosts, or null when it can. */
export async function secretStoreProblem(name: string, hosts: readonly string[]): Promise<string | null> {
  if (hosts.length === 0) {
    return (
      'You run in the sandbox, so Seti keeps the secret in its secret store and its proxy adds it on the ' +
      'hosts you name. Call ask_secret again with the hosts that need it.'
    )
  }
  const existing = (await connectionRows.list()).find((row) => row.env === name)
  if (existing === undefined) {
    return null
  }
  const same = existing.hosts.length === hosts.length && existing.hosts.every((host) => hosts.includes(host))
  if (!same) {
    return `The connection ${existing.name} already uses ${name} on ${existing.hosts.join(', ')}; ask for those hosts.`
  }
  return existing.kind === 'key' && existing.slots.value === undefined
    ? null
    : `The connection ${existing.name} already holds ${name}; ask the user to add it to your credential instead.`
}

/**
 * Seals the value into the connection for the name and hosts, in the agent's credential; a name
 * the user chose (`fresh`) never joins a connection that already has it.
 */
export async function storeSecret(task: Task, secret: QuestionSecret, value: string, fresh = false): Promise<void> {
  await placeKeyRequest(task, { kind: 'api_key', env: secret.name, hosts: secret.hosts }, value, { fresh })
}

/**
 * What the agent's ask_secret call returns once the user supplied the secret, never the value;
 * `live` means its running sandbox already took the connection.
 */
export function suppliedText(secret: QuestionSecret, file: string | null, live = false): string {
  if (file !== null) {
    return (
      `The value of ${secret.name} is in ${file}. Read it from there when you need it, in the command or ` +
      'code that uses it; never open it with the Read tool, print it, log it or commit it, since any of ' +
      'those puts it in your transcript.'
    )
  }
  const stored = `The user stored ${secret.name} in Seti's secret store for ${secret.hosts.join(', ')}.`
  const swapped = "a placeholder that Seti's proxy swaps for the value on those hosts"
  if (live) {
    return `${stored} ${liveVariableText(secret.name)} It holds ${swapped}; you never see the value, so never print it or ask for it.`
  }
  return (
    `${stored} From your next turn your session has $${secret.name}, holding ${swapped}. You never see the ` +
    'value; never print it or ask for it.'
  )
}
