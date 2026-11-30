import fs from 'node:fs'
import path from 'node:path'
import { CLAUDE_ALIASES, CODEX_MODELS, GEMINI_MODELS, passingRows, type StoredRuntime } from '@seti/shared'

type Proven = readonly (readonly [StoredRuntime, string])[]

/** Every model the suite's scripted runtimes stand in for, which its default proof file proves. */
export const EVERY_MODEL: Proven = [
  ...CLAUDE_ALIASES.map((model) => ['claude', model] as const),
  ...CODEX_MODELS.map((model) => ['codex', model] as const),
  ...GEMINI_MODELS.map((model) => ['gemini', model] as const),
]

/** Writes a proof file that proves only the models given, for a server's SETI_PROOF_FILE. */
export function proofFile(dir: string, name: string, proven: Proven): string {
  const file = path.join(dir, `proof-${name}.json`)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ rows: proven.flatMap(([runtime, model]) => passingRows(runtime, model)) }))
  return file
}
