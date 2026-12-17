import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import type { Commit } from './commits.js'

/** What a release archive says about itself in release.json at its root. */
export const releaseInfo = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  date: z.iso.datetime({ offset: true }),
  modApi: z.string(),
  /** The newest database migration it applies; an older release runs on no newer schema. */
  schema: z.number().int(),
  repository: z.url(),
})

export type ReleaseInfo = z.infer<typeof releaseInfo>

const entry = z.object({
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  date: z.string(),
  type: z.string().nullable(),
  scope: z.string().nullable(),
  breaking: z.boolean(),
  description: z.string(),
  pr: z.number().int().nullable(),
  body: z.string(),
  notable: z.boolean(),
})

/** The history a release archive carries in changelog.json, newest first. */
export const releaseHistory = z.object({ entries: z.array(entry) })

export const RELEASE_FILE = 'release.json'
export const HISTORY_FILE = 'changelog.json'

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** The release `dir` was unpacked from, or null for a git checkout or a broken release.json. */
export function installedRelease(dir: string): ReleaseInfo | null {
  const parsed = releaseInfo.safeParse(readJson(path.join(dir, RELEASE_FILE)))
  return parsed.success ? parsed.data : null
}

/**
 * The folder a release install keeps `releases/` and `current` in, for the unpacked release at
 * `dir`, as scripts/seti finds it; null for a git checkout.
 */
export function releaseInstallBase(dir: string): string | null {
  if (installedRelease(dir) === null) {
    return null
  }
  try {
    const releases = path.dirname(fs.realpathSync(dir))
    return path.basename(releases) === 'releases' ? path.dirname(releases) : null
  } catch {
    return null
  }
}

/** The commits the release archive in `dir` lists, newest first; empty when it lists none. */
export function installedHistory(dir: string): Commit[] {
  const parsed = releaseHistory.safeParse(readJson(path.join(dir, HISTORY_FILE)))
  return parsed.success ? parsed.data.entries : []
}
