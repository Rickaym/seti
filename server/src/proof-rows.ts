import fs from 'node:fs'
import { proofFile, TRACKED_PROOF, type ProofRow } from '@seti/shared'
import { PROOF_FILE } from './config.js'

let loaded: readonly ProofRow[] | null = null

/** The proof rows that decide which models Seti offers: a test's own file where one is named. */
export function proofRows(): readonly ProofRow[] {
  loaded ??= PROOF_FILE === '' ? TRACKED_PROOF : proofFile.parse(JSON.parse(fs.readFileSync(PROOF_FILE, 'utf8'))).rows
  return loaded
}
