import fs from 'node:fs'
import path from 'node:path'
import { RESERVE_ROOT } from './config.js'

/** The database reserve and the name it is written under until it is whole. */
export const RESERVE_FILE = path.join(RESERVE_ROOT, 'postgres.reserve')
export const RESERVE_PART = `${RESERVE_FILE}.part`

/**
 * Deletes the database reserve, or its half-written copy, and nothing else: the path must be one
 * of those two exactly and a plain file, never a link. Like owned-dirs for Seti's own folders,
 * this is the only way Seti removes a file of its own. Returns false when there was none.
 */
export async function removeReserveFile(file: string): Promise<boolean> {
  if (file !== RESERVE_FILE && file !== RESERVE_PART) {
    throw new Error(`${file} is not the database reserve`)
  }
  const stat = await fs.promises.lstat(file).catch(() => null)
  if (stat === null) {
    return false
  }
  if (!stat.isFile()) {
    throw new Error(`${file} is not a plain file, so Seti leaves it`)
  }
  await fs.promises.unlink(file)
  return true
}
