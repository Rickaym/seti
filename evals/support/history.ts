import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { EVALS_DIR } from './case.js'

const REPO = path.join(EVALS_DIR, '..')
const SECOND_MS = 1000

const entry = z.union([
  z.strictObject({ user: z.string() }),
  z.strictObject({ agent: z.string() }),
  /** Files of this repo, by pattern, each as one Read call that gave the whole file. */
  z.strictObject({ read: z.string() }),
  z.strictObject({ use: z.string(), with: z.looseObject({}), gives: z.string() }),
])

/** An earlier conversation: the opening message that a new agent really gets, then what followed. */
const history = z.strictObject({ opening: z.string(), then: z.array(entry).min(1) })
export type History = z.output<typeof history>

export const readHistory = (name: string): History =>
  history.parse(JSON.parse(fs.readFileSync(path.join(EVALS_DIR, 'histories', `${name}.json`), 'utf8')))

interface Said {
  role: 'user' | 'assistant'
  content: unknown[]
}

const text = (words: string) => ({ type: 'text', text: words })

function used(name: string, input: unknown, gives: string): Said[] {
  const id = `toolu_${randomUUID().replaceAll('-', '').slice(0, 24)}`
  return [
    { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: gives }] },
  ]
}

const numbered = (body: string) =>
  body
    .split('\n')
    .map((line, index) => `${String(index + 1)}\t${line}`)
    .join('\n')

/** One Read call per file the pattern names, as if a clone of this repo lay in the agent's folder. */
function reads(pattern: string, cwd: string): Said[] {
  const files = fs.globSync(pattern, { cwd: REPO }).toSorted((a, b) => a.localeCompare(b, 'en'))
  if (files.length === 0) {
    throw new Error(`The history reads ${pattern}, which names no file`)
  }
  return files.flatMap((file) =>
    used(
      'Read',
      { file_path: path.join(cwd, 'reference', file) },
      numbered(fs.readFileSync(path.join(REPO, file), 'utf8')),
    ),
  )
}

function saidIn(each: z.output<typeof entry>, cwd: string): Said[] {
  if ('user' in each) {
    return [{ role: 'user', content: [text(each.user)] }]
  }
  if ('agent' in each) {
    return [{ role: 'assistant', content: [text(each.agent)] }]
  }
  return 'read' in each ? reads(each.read, cwd) : used(each.use, each.with, each.gives)
}

interface Row {
  type: string
  uuid?: string
  timestamp?: string
  isSidechain?: boolean
  [key: string]: unknown
}

const isTurn = (row: Row) => (row.type === 'user' || row.type === 'assistant') && row.isSidechain !== true

/** The rows of a Claude Code session file that carry on from its last turn with the history. */
export function continued(session: string, { then }: History, model: string): string {
  const rows = session
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Row)
  const last = rows.findLast(isTurn)
  if (last === undefined) {
    throw new Error('The opening turn left no session to continue')
  }
  const { cwd, sessionId, version, gitBranch, userType, entrypoint } = last
  const shared = { isSidechain: false, cwd, sessionId, version, gitBranch, userType, entrypoint }
  const began = last.timestamp === undefined ? Date.now() : Date.parse(last.timestamp)
  let parentUuid = rows.findLast((row) => row.uuid !== undefined && row.isSidechain !== true)?.uuid
  const added = then
    .flatMap((each) => saidIn(each, String(cwd)))
    .map(({ role, content }, index) => {
      const uuid = randomUUID()
      const answer = { id: `msg_${uuid.replaceAll('-', '').slice(0, 24)}`, type: 'message', model, stop_sequence: null }
      const usage = { input_tokens: 0, output_tokens: 0 }
      const row = {
        parentUuid,
        ...shared,
        type: role,
        message: role === 'user' ? { role, content } : { ...answer, role, content, stop_reason: 'end_turn', usage },
        uuid,
        timestamp: new Date(began + (index + 1) * SECOND_MS).toISOString(),
      }
      parentUuid = uuid
      return JSON.stringify(row)
    })
  return `${added.join('\n')}\n`
}

/** Adds the history to the agent's own session file, which its next message resumes. */
export function continueSession(claudeHome: string, sessionId: string, story: History, model: string): void {
  const [file] = fs.globSync(`projects/*/${sessionId}.jsonl`, { cwd: claudeHome })
  if (file === undefined) {
    throw new Error('The opening turn left no session file')
  }
  const whole = path.join(claudeHome, file)
  fs.appendFileSync(whole, continued(fs.readFileSync(whole, 'utf8'), story, model))
}
