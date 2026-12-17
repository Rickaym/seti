import type { NetworkHostKind, NetworkHostValues, NetworkRule } from '@seti/shared'
import { now, sql, transaction, type Db } from '../db.js'

/** A host as stored, without the default and sets its view adds. */
export interface NetworkHostRow {
  alias: string
  address: string
  kind: NetworkHostKind
  rules: NetworkRule[]
  private: boolean
  created_at: string
  updated_at: string
}

const COLUMNS = sql`alias, address, kind, rules, private, created_at, updated_at`

const rulesJson = (rules: readonly NetworkRule[]) => sql.json(rules.map((rule) => ({ ...rule })))

/** Names of the credentials whose set turns the host on. */
async function setsOf(tx: Db, alias: string): Promise<string[]> {
  const sets = await tx<{ name: string }[]>`SELECT p.name FROM credential_access s
    JOIN credential_profile p ON p.id = s.profile_id
    WHERE s.kind = 'nethost' AND s.enabled AND s.item = ${alias} ORDER BY lower(p.name)`
  return sets.map((row) => row.name)
}

export const networkHostStore = {
  list: async (): Promise<NetworkHostRow[]> =>
    sql<NetworkHostRow[]>`SELECT ${COLUMNS} FROM network_host ORDER BY lower(alias), alias`,
  get: async (alias: string): Promise<NetworkHostRow | undefined> => {
    const [row] = await sql<NetworkHostRow[]>`SELECT ${COLUMNS} FROM network_host WHERE alias = ${alias}`
    return row
  },
  insert: async (alias: string, host: NetworkHostValues): Promise<void> => {
    const at = now()
    await sql`INSERT INTO network_host (alias, address, kind, rules, private, created_at, updated_at)
      VALUES (${alias}, ${host.address}, ${host.kind}, ${rulesJson(host.rules)}, ${host.private}, ${at}, ${at})`
  },
  update: async (alias: string, host: NetworkHostValues): Promise<void> => {
    await sql`UPDATE network_host SET address = ${host.address}, kind = ${host.kind}, rules = ${rulesJson(host.rules)},
      private = ${host.private}, updated_at = ${now()} WHERE alias = ${alias}`
  },
  /** Deletes a host with its default, every agent's choice and set entry; returns those sets. */
  delete: async (alias: string): Promise<string[]> =>
    transaction(async (tx) => {
      const sets = await setsOf(tx, alias)
      await tx`DELETE FROM credential_access WHERE kind = 'nethost' AND item = ${alias}`
      await tx`DELETE FROM access_default WHERE kind = 'nethost' AND item = ${alias}`
      await tx`DELETE FROM task_access WHERE kind = 'nethost' AND item = ${alias}`
      await tx`DELETE FROM network_host WHERE alias = ${alias}`
      return sets
    }),
  /** Which credentials turn each host on in their access set. */
  sets: async (): Promise<{ profile_id: string; profile_name: string; alias: string }[]> =>
    sql`SELECT s.profile_id, p.name AS profile_name, s.item AS alias FROM credential_access s
      JOIN credential_profile p ON p.id = s.profile_id WHERE s.kind = 'nethost' AND s.enabled
      ORDER BY (s.profile_id = 'default') DESC, lower(p.name)`,
}
