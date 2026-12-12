import fs from 'node:fs'
import { z } from 'zod'
import { TEST_DISK_FILE } from './config.js'

/** The free and total bytes of one disk. */
export interface Room {
  free: number
  total: number
}

/** Reads the disk under a folder; tests pass their own. */
export type RoomReader = (dir: string) => Promise<Room | null>

const testRoomSchema = z.object({ free: z.number().nonnegative(), total: z.number().positive() })

async function testRoom(): Promise<Room | null> {
  try {
    const parsed = testRoomSchema.safeParse(JSON.parse(await fs.promises.readFile(TEST_DISK_FILE, 'utf8')))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** The free space a user without root may write on the disk under `dir`; a test file stands in. */
export async function readRoom(dir: string): Promise<Room | null> {
  if (TEST_DISK_FILE !== '') {
    return testRoom()
  }
  const stats = await fs.promises.statfs(dir).catch(() => null)
  return stats === null ? null : { free: stats.bavail * stats.bsize, total: stats.blocks * stats.bsize }
}
