import {
  coversHost,
  REQUEST_RATE_WINDOW_MS,
  type AskSecretInput,
  type Question,
  type QuestionSecret,
  type Task,
} from '@seti/shared'
import { tasks } from './db.js'
import { redactSecrets } from './scrub.js'
import { ToolRefusal } from './seti-tools/tool.js'
import { connectionRows, type ConnectionRow } from './store/connections.js'
import { questions } from './store/questions.js'

const heldText = (name: string) =>
  `Your credential already has $${name}; its placeholder is in your environment. If the service ` +
  `refuses it (such as 401 or 403), call ask_secret again with a reason saying what it answered, ` +
  'and the user can enter a new value.'

const elsewhereText = (name: string, hosts: readonly string[]) =>
  `Your credential has $${name}, but Seti's proxy does not send it to ${hosts.join(', ')}, and ` +
  'ask_secret never changes where a key goes. To have it sent there, call request_change with ' +
  `{kind: "api_key", env: "${name}", hosts: [those hosts]} and a reason; the user decides. For a ` +
  'new value where it is sent now, call ask_secret without those hosts.'

/** The connection in the agent's credential that gives it the variable, if any. */
export async function heldConnection(task: Task, name: string): Promise<ConnectionRow | undefined> {
  return (await connectionRows.ofProfile(task.profile_id)).find((row) => row.env === name)
}

/** Refuses a second open ask for the variable, and one the user denied within the hour. */
async function checkAgain(task: Task, name: string): Promise<void> {
  const since = new Date(Date.now() - REQUEST_RATE_WINDOW_MS).toISOString()
  const asks = await questions.asksAgain(task.id, name, since)
  if (asks.some((ask) => ask.status === 'open')) {
    throw new ToolRefusal(`Your request for a new value of ${name} already waits for the user.`)
  }
  if (asks.length > 0) {
    throw new ToolRefusal(
      `The user denied a new value of ${name} within the last hour. Go on without it, or end your ` +
        'turn and say what the service answered.',
    )
  }
}

/**
 * The question for a new value of a variable the agent's credential has, or the refusal it gets.
 * Each answer reads the same whether the connection holds a value or none.
 */
export async function askAgain(task: Task, input: AskSecretInput, held: ConnectionRow): Promise<QuestionSecret> {
  const elsewhere = input.hosts.filter((host) => !coversHost(held.hosts, host))
  if (elsewhere.length > 0) {
    throw new ToolRefusal(elsewhereText(input.name, elsewhere))
  }
  if (input.reason === undefined) {
    throw new ToolRefusal(heldText(input.name))
  }
  if (held.kind !== 'key') {
    throw new ToolRefusal(
      `Seti mints the tokens for $${input.name} itself, so there is no value to replace; tell the user ` +
        'what the service answered.',
    )
  }
  await checkAgain(task, input.name)
  return { name: input.name, hosts: held.hosts, delivery: 'secret_store', reason: redactSecrets(input.reason) }
}

/** What the ask-again call returns once the user saved a value; never the value. */
export function savedAgainText(secret: QuestionSecret, live: boolean): string {
  const saved = `The user saved a new value of ${secret.name} for ${secret.hosts.join(', ')}.`
  const when = live ? 'now adds it, so retry in this turn' : 'adds it from your next turn'
  return `${saved} Your $${secret.name} placeholder stays the same and Seti's proxy ${when}; never print it.`
}

/** The connection an open ask again would replace: the asker's own, while it holds a value. */
async function replacedBy(question: Question): Promise<ConnectionRow | undefined> {
  const name = question.secret?.reason === undefined ? undefined : question.secret.name
  const task = question.status === 'open' && name !== undefined ? await tasks.get(question.task_id) : undefined
  const row = task === undefined || name === undefined ? undefined : await heldConnection(task, name)
  return row?.kind === 'key' && row.slots.value !== undefined ? row : undefined
}

/**
 * Adds, for the user's view, the connection an open ask again replaces while it holds a value;
 * one holding none reads as a first ask. Agents' own listings never get this.
 */
export async function withReplacements(list: readonly Question[]): Promise<Question[]> {
  return Promise.all(
    list.map(async (question) => {
      const row = await replacedBy(question)
      if (question.secret === null || row === undefined) {
        return question
      }
      const replaces = { connection: row.name, others: Math.max(0, (await connectionRows.agentCount(row.id)) - 1) }
      return { ...question, secret: { ...question.secret, replaces } }
    }),
  )
}
