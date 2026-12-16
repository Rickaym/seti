import type { EaIndexStatus } from '@seti/shared'
import type { Check } from './doctor.js'

const SECTION = 'Search (optional)'
const ENDPOINT_FIX = 'Settings, EA, Search: save an embeddings endpoint'

const count = (n: number) => n.toLocaleString('en')

/** The step pgvector lacks: the package on the server, or the extension in the database. */
function pgvectorCheck(status: EaIndexStatus): Check {
  if (status.pgvector_fix === null) {
    return {
      section: SECTION,
      state: 'info',
      label: 'pgvector is in the database; search starts using it within a minute',
    }
  }
  const label =
    status.pgvector === 'available'
      ? "matching by meaning is off: pgvector is installed but not created in Seti's database"
      : 'matching by meaning is off: the pgvector package is not installed on the database server'
  return { section: SECTION, state: 'info', label, fix: status.pgvector_fix }
}

/** Whether search matches by meaning, what it lacks, and how far the first embedding run is. */
export function searchChecks(status: EaIndexStatus): Check[] {
  const checks: Check[] = []
  if (status.missing.includes('endpoint')) {
    const label = 'matching by meaning is off: Seti has no embeddings endpoint'
    checks.push({ section: SECTION, state: 'info', label, fix: ENDPOINT_FIX })
  }
  if (status.missing.includes('pgvector')) {
    checks.push(pgvectorCheck(status))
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
