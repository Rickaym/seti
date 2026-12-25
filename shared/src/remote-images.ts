import { z } from 'zod'

/** The image types Seti loads from outside, each told by its first bytes as well as its header. */
export const REMOTE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const

export type RemoteImageType = (typeof REMOTE_IMAGE_TYPES)[number]

/** One image outside Seti that the user clicked to load, by the address the text gave. */
export const remoteImageInput = z.object({ url: z.string().min(1).max(2048) })

/** The image Seti fetched for the user, as its type and base64 bytes. */
export interface RemoteImage {
  type: RemoteImageType
  base64: string
}
