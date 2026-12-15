import type { Db } from '../pg.js'

/** A schema change; startup applies the pending ones in version order, all in one transaction. */
export interface Migration {
  version: number
  name: string
  sql: string
  /** Moves data SQL alone cannot, after `sql`, in the same transaction. */
  run?: (tx: Db) => Promise<void>
}
