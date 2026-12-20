import { now, sql, transaction } from '../db.js'
import { HttpError } from '../http.js'

type Runtime = 'claude' | 'codex'

export async function assignedLogin(profile: string, runtime: Runtime) {
  const [row] = await sql<
    { login_id: string }[]
  >`SELECT login_id FROM profile_login WHERE profile_id=${profile} AND runtime=${runtime}`
  return row?.login_id ?? null
}

export async function requireUnassigned(runtime: Runtime, id: string) {
  const [used] = await sql`SELECT 1 FROM profile_login WHERE login_id=${id} AND runtime=${runtime} LIMIT 1`
  if (used !== undefined) {
    throw new HttpError(409, 'Remove this login from its credential profiles first.')
  }
}

export async function bindLogin(profile: string, runtime: Runtime, id: string | null) {
  await transaction(async (db) => {
    if (id === null) {
      await db`DELETE FROM profile_login WHERE profile_id=${profile} AND runtime=${runtime}`
    } else {
      await db`INSERT INTO profile_login(profile_id,runtime,login_id) VALUES (${profile},${runtime},${id})
 ON CONFLICT(profile_id,runtime) DO UPDATE SET login_id=excluded.login_id`
    }
    await db`UPDATE credential_profile SET updated_at=${now()} WHERE id=${profile}`
  })
}

export async function profileAccounts() {
  const rows = await sql<{ profile_id: string; runtime: Runtime; login_id: string; identity: string | null }[]>`
    SELECT p.profile_id, p.runtime, p.login_id, c.identity
    FROM profile_login p LEFT JOIN claude_login c ON p.runtime='claude' AND c.id=p.login_id`
  return new Map(rows.map((row) => [`${row.runtime}:${row.profile_id}`, row]))
}
