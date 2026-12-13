import type { OpenReason } from '@seti/shared'
import { sql } from '../db.js'

/** Host network on with its reason and note, or off with neither, in one write. */
export async function setHostNetwork(id: string, open: { reason: OpenReason; note: string | null } | null) {
  await sql`UPDATE task SET host_network = ${open !== null}, open_reason = ${open?.reason ?? null},
    open_note = ${open?.note ?? null} WHERE id = ${id}`
}

/** Keeps the user's yes to the agent using a cloud identity this machine may have. */
export async function rememberCloudOk(id: string): Promise<void> {
  await sql`UPDATE task SET cloud_identity_ok = TRUE WHERE id = ${id}`
}
