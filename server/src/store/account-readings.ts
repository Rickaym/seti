import { LIMIT_SOURCES, usageWindows, type LimitSource, type UsageWindow } from '@seti/shared'
import { z } from 'zod'
import { sql } from '../db.js'

export interface StoredReading {
  key: string
  windows: UsageWindow[]
  source: LimitSource
  read_at: string
}

const rowSchema = z.object({
  key: z.string(),
  windows: usageWindows,
  source: z.enum(LIMIT_SOURCES).catch('kept'),
  read_at: z.string(),
})

/** The last plan limits read for each account, by its opaque key; windows only. */
export const accountReadings = {
  list: async (): Promise<StoredReading[]> =>
    (await sql<object[]>`SELECT key, windows, source, read_at FROM account_reading`).flatMap((row) => {
      const parsed = rowSchema.safeParse(row)
      return parsed.success ? [parsed.data] : []
    }),
  /** Keeps a reading unless the one stored is newer. */
  save: async (reading: StoredReading): Promise<void> => {
    const windows = sql.json(reading.windows.map((w) => ({ ...w })))
    await sql`INSERT INTO account_reading (key, windows, source, read_at)
      VALUES (${reading.key}, ${windows}, ${reading.source}, ${reading.read_at})
      ON CONFLICT (key) DO UPDATE SET windows = EXCLUDED.windows, source = EXCLUDED.source,
        read_at = EXCLUDED.read_at
      WHERE account_reading.read_at <= EXCLUDED.read_at`
  },
}
