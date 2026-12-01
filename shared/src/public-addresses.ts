import { z } from 'zod'

/** What a public address serves: share links, or webhook deliveries. */
export const PUBLIC_SURFACES = ['share', 'hooks'] as const
export type PublicSurface = (typeof PUBLIC_SURFACES)[number]

/** Each surface's own https origin, such as https://share.example.com; null for none. */
export type PublicAddresses = Record<PublicSurface, string | null>

export const publicAddressParam = z.object({ surface: z.enum(PUBLIC_SURFACES) })

/** A bare https origin on a public hostname, or null to serve the surface only on Seti's host. */
export const publicAddressInput = z.object({ url: z.string().trim().max(300).nullable() }).strict()
export type PublicAddressInput = z.input<typeof publicAddressInput>
