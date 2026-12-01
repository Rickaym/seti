import { randomUUID } from 'node:crypto'
import { GEMINI_MODELS, passingRows, type ProofRow } from '@seti/shared'
import { openSeedDb } from './db.js'
import { paths, SUITE_ROOT } from './env.js'
import { FAKE_CLAUDE_ENV } from './processes.js'
import { proofFile } from './proof-file.js'

/** A model this server does not offer, which an existing agent may still run on. */
export const UNOFFERED = 'sonnet'

/** Every Gemini model passing each check but the question, so Settings names that one check. */
const QUESTION_FAILS: ProofRow[] = GEMINI_MODELS.flatMap((model) =>
  passingRows('gemini', model).map((row) => (row.feature === 'question' ? { ...row, outcome: 'fail' as const } : row)),
)

/** A server whose proof clears Opus, Haiku and one Codex model, and no Gemini model. */
export const SOME_PROVEN_ENV = {
  ...FAKE_CLAUDE_ENV,
  SETI_PROOF_FILE: proofFile(
    SUITE_ROOT,
    'some',
    [
      ['claude', 'opus'],
      ['claude', 'haiku'],
      ['codex', 'gpt-5.5'],
    ],
    QUESTION_FAILS,
  ),
}

/** Seeds an idle Claude Code agent that started on a model this server no longer offers. */
export async function seedUnofferedAgent(title: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  try {
    await db.idleTask(id, title, paths.checkout, new Date().toISOString())
    await db.run(`UPDATE task SET requested_model = ?, model = ?, sandbox = 0 WHERE id = ?`, UNOFFERED, UNOFFERED, id)
  } finally {
    await db.close()
  }
  return id
}
