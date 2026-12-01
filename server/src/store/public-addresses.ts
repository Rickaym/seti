import type { PublicAddresses, PublicSurface } from '@seti/shared'
import { sql } from '../db.js'

export const publicAddressRows = {
  all: async (): Promise<PublicAddresses> => {
    const rows = await sql<{ surface: PublicSurface; origin: string }[]>`SELECT surface, origin FROM public_address`
    const of = (surface: PublicSurface) => rows.find((row) => row.surface === surface)?.origin ?? null
    return { share: of('share'), hooks: of('hooks') }
  },
  set: async (surface: PublicSurface, origin: string | null, at: string): Promise<void> => {
    if (origin === null) {
      await sql`DELETE FROM public_address WHERE surface = ${surface}`
      return
    }
    await sql`INSERT INTO public_address (surface, origin, updated_at) VALUES (${surface}, ${origin}, ${at})
      ON CONFLICT (surface) DO UPDATE SET origin = excluded.origin, updated_at = excluded.updated_at`
  },
}
