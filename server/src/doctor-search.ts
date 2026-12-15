import type { EaIndexStatus } from '@seti/shared'
import type { Check } from './doctor.js'

const SECTION = 'Search (optional)'
const ENDPOINT_FIX = 'write an OpenAI API key to the openai-api-key credential file, then restart Seti'

const count = (n: number) => n.toLocaleString('en')

/** Whether search matches by meaning, what it lacks, and how far the first embedding run is. */
export function searchChecks(status: EaIndexStatus): Check[] {
  const checks: Check[] = []
  if (status.missing.includes('endpoint')) {
    const label = 'matching by meaning is off: Seti has no embeddings endpoint'
    checks.push({ section: SECTION, state: 'info', label, fix: ENDPOINT_FIX })
  }
  if (status.missing.includes('pgvector')) {
    const label =
      status.pgvector_fix === null
        ? 'pgvector is in the database; search starts using it within a minute'
        : "matching by meaning is off: pgvector is not created in Seti's database"
    checks.push(
      status.pgvector_fix === null
        ? { section: SECTION, state: 'info', label }
        : { section: SECTION, state: 'info', label, fix: status.pgvector_fix },
    )
  }
  if (status.embed_error !== null) {
    const label = `embedding fails: ${status.embed_error}`
    checks.push({ section: SECTION, state: 'warn', label, fix: 'check the embeddings key and endpoint' })
  }
  const embedded = `${count(status.embedded)} of ${count(status.documents)} documents embedded`
  if (status.missing.length === 0) {
    checks.push({ section: SECTION, state: 'ok', label: `search matches by meaning; ${embedded}` })
  } else if (status.embeddings) {
    checks.push({ section: SECTION, state: 'info', label: embedded })
  }
  return checks
}
