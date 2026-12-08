import { sql } from '../db.js'

/** Turns Seti's proxy for the agent outside the sandbox on or off. */
export async function setUnsandboxedProxy(id: string, on: boolean): Promise<void> {
  await sql`UPDATE task SET unsandboxed_proxy = ${on} WHERE id = ${id}`
}
