import { createHash } from 'node:crypto'
import { now, sql, transaction } from '../db.js'

/** One document of a mod at most, and all of one mod's documents together. */
export const MOD_DOCUMENT_MAX = 4 * 1024 * 1024
export const MOD_DOCUMENTS_TOTAL_MAX = 64 * 1024 * 1024

/** A document the store refuses because it or the mod's documents would be too large. */
export class ModDocumentFull extends Error {}

/** A document without its text, as a listing gives it. */
export interface ModDocumentMeta {
  key: string
  bytes: number
  /** sha256 of the text, which a write names as its base. */
  hash: string
  created_at: string
  updated_at: string
}

const hashOf = (text: string) => createHash('sha256').update(text).digest('hex')

const megabytes = (bytes: number) => `${String(Math.round((bytes / 1024 / 1024) * 10) / 10)} MB`

type Row = ModDocumentMeta & { body: string }

export const modDocuments = {
  get: async (modId: string, key: string): Promise<(ModDocumentMeta & { text: string }) | null> => {
    const [row] = await sql<Row[]>`SELECT key, body, bytes, hash, created_at, updated_at FROM mod_document
      WHERE mod_id = ${modId} AND key = ${key}`
    if (row === undefined) {
      return null
    }
    const { body, ...meta } = row
    return { ...meta, text: body }
  },
  /** The mod's documents whose keys start with `prefix`, most recently changed first. */
  list: async (modId: string, prefix: string): Promise<ModDocumentMeta[]> => {
    return sql<ModDocumentMeta[]>`SELECT key, bytes, hash, created_at, updated_at FROM mod_document
      WHERE mod_id = ${modId} AND starts_with(key, ${prefix}) ORDER BY updated_at DESC, key`
  },
  /**
   * Writes the text when the stored one still has `baseHash` (null: there must be none yet, or any
   * when `baseHash` is undefined); answers the new hash, or null when it changed since.
   */
  put: async (modId: string, key: string, text: string, baseHash?: string | null): Promise<string | null> => {
    const bytes = Buffer.byteLength(text)
    if (bytes > MOD_DOCUMENT_MAX) {
      throw new ModDocumentFull(`It is ${megabytes(bytes)}, and one is kept up to ${megabytes(MOD_DOCUMENT_MAX)}`)
    }
    return transaction(async (tx) => {
      const lock = `mod_document:${modId}`
      await tx`SELECT pg_advisory_xact_lock(hashtext(${lock}))`
      const [current] = await tx<{ hash: string }[]>`SELECT hash FROM mod_document
        WHERE mod_id = ${modId} AND key = ${key}`
      if (baseHash !== undefined && (current?.hash ?? null) !== baseHash) {
        return null
      }
      const [row] = await tx<{ total: number }[]>`SELECT COALESCE(SUM(bytes), 0)::bigint::int AS total
        FROM mod_document WHERE mod_id = ${modId} AND key <> ${key}`
      if ((row?.total ?? 0) + bytes > MOD_DOCUMENTS_TOTAL_MAX) {
        throw new ModDocumentFull(`All of them together are kept up to ${megabytes(MOD_DOCUMENTS_TOTAL_MAX)}`)
      }
      const at = now()
      const hash = hashOf(text)
      await tx`INSERT INTO mod_document (mod_id, key, body, bytes, hash, created_at, updated_at)
        VALUES (${modId}, ${key}, ${text}, ${bytes}, ${hash}, ${at}, ${at})
        ON CONFLICT (mod_id, key) DO UPDATE SET body = excluded.body, bytes = excluded.bytes,
          hash = excluded.hash, updated_at = excluded.updated_at`
      return hash
    })
  },
  delete: async (modId: string, key: string): Promise<void> => {
    await sql`DELETE FROM mod_document WHERE mod_id = ${modId} AND key = ${key}`
  },
  /** How many bytes every mod's documents take, for Storage. */
  totalBytes: async (): Promise<number> =>
    (await sql<{ total: number }[]>`SELECT COALESCE(SUM(bytes), 0)::bigint::int AS total FROM mod_document`).at(0)
      ?.total ?? 0,
}
