import { sql } from '../db.js'

/** A folder's size as a walk left it, when it was kept and how long it stands. */
export interface StoredSize {
  dir: string
  bytes: number
  files: number
  capped: boolean
  measured_at: string | null
  at_ms: number
  ttl_ms: number
}

/** Rows one statement writes at most, well under PostgreSQL's parameter limit. */
const CHUNK = 5000

/** The folders above `dir`, nearest first. */
function above(dir: string): string[] {
  const found: string[] = []
  for (let up = dir.slice(0, dir.lastIndexOf('/')); up.length > 0; up = up.slice(0, up.lastIndexOf('/'))) {
    found.push(up)
  }
  return found
}

/** Folder sizes kept across restarts. */
export const folderSizes = {
  all: async (): Promise<StoredSize[]> =>
    sql<StoredSize[]>`SELECT dir, bytes, files, capped, measured_at, at_ms, ttl_ms FROM folder_sizes`,
  save: async (rows: readonly StoredSize[]): Promise<void> => {
    for (let at = 0; at < rows.length; at += CHUNK) {
      const chunk = rows.slice(at, at + CHUNK).map((row) => ({ ...row }))
      await sql`INSERT INTO folder_sizes ${sql(chunk)} ON CONFLICT (dir) DO UPDATE SET bytes = excluded.bytes,
        files = excluded.files, capped = excluded.capped, measured_at = excluded.measured_at,
        at_ms = excluded.at_ms, ttl_ms = excluded.ttl_ms`
    }
  },
  /** Drops the folder, everything in it and every folder above it. */
  forget: async (dir: string): Promise<void> => {
    const inside = `${dir}/`
    await sql`DELETE FROM folder_sizes WHERE dir = ${dir} OR starts_with(dir, ${inside})
      OR dir = ANY(${above(dir)})`
  },
  /** Drops exactly these folders' sizes. */
  drop: async (dirs: readonly string[]): Promise<void> => {
    if (dirs.length > 0) {
      await sql`DELETE FROM folder_sizes WHERE dir = ANY(${dirs})`
    }
  },
}
