import { z } from 'zod'

/** The most files one agent keeps pinned at the top of its Files. */
export const FILE_PINS_MAX = 12

/** A file to pin, by the root it is in and its path relative to that root. */
export const filePinInput = z.object({
  root: z.string().min(1).max(64),
  path: z.string().min(1).max(4096),
})
export type FilePinInput = z.input<typeof filePinInput>

export const filePinParams = z.object({
  id: z.string().min(1),
  pin: z
    .string()
    .regex(/^\d{1,15}$/, 'Unknown pin')
    .transform(Number),
})

/** A pinned file as the Files view shows it; a missing one names where it was. */
export interface FilePin {
  id: number
  root: string
  /** The root's label, or its id when the agent no longer has that root. */
  root_label: string
  /** Relative to the root, with forward slashes. */
  path: string
  name: string
  /** The folder it is in, relative to the root; empty at the root's top. */
  folder: string
  /** The file is gone, moved outside Seti or no longer one Files may show. */
  missing: boolean
  size: number | null
  mtime: string | null
  /** It changed since the user last opened it in Files. */
  changed: boolean
  pinned_at: string
}

export interface FilePins {
  pins: FilePin[]
  max: number
}
