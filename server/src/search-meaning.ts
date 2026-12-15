import type { MeaningMissing, MeaningOff, PgvectorState } from '@seti/shared'
import { DATABASE_URL } from './config.js'
import { databaseOf } from './pg.js'

/** The commands that give Seti's database pgvector, for a database superuser; null once it has it. */
export function pgvectorFix(state: PgvectorState, major: number, database = databaseOf(DATABASE_URL)): string | null {
  if (state === 'installed') {
    return null
  }
  const create = `sudo -u postgres psql -d ${database} -c 'CREATE EXTENSION IF NOT EXISTS vector'`
  return state === 'available' ? create : `sudo apt-get install postgresql-${String(major)}-pgvector\n${create}`
}

/** What matching by meaning lacks: an embeddings endpoint, then pgvector. */
export function meaningMissing(status: { embeddings: boolean; vector: boolean }): MeaningMissing[] {
  return [...(status.embeddings ? [] : ['endpoint' as const]), ...(status.vector ? [] : ['pgvector' as const])]
}

/** Why a hybrid search came back by words: the first thing missing, or the endpoint not answering. */
export function meaningOff(status: { embeddings: boolean; vector: boolean }, embedded: boolean): MeaningOff | null {
  const [first] = meaningMissing(status)
  if (first !== undefined) {
    return first
  }
  return embedded ? null : 'unanswered'
}
