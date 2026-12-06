import fs from 'node:fs'
import { CHANGELOG_LIMIT_MAX, type Changelog, type SetiVersion } from '@seti/shared'
import { type Commit, FIELD, isoDate, readCommits } from './commits.js'
import { git } from './git.js'
import { productVersionOf } from './product-version.js'
import { installedHistory, installedRelease } from './release-install.js'
import { changelogStore } from './store/changelog.js'

/** The version a release archive states, for Seti unpacked from one rather than cloned. */
function releaseVersion(dir: string): SetiVersion | null {
  const release = installedRelease(dir)
  return release === null ? null : { commit: release.commit, date: release.date, release: release.version }
}

async function readVersion(dir: string): Promise<SetiVersion | null> {
  try {
    const top = await git(dir, 'rev-parse', '--show-toplevel')
    if (fs.realpathSync(top) !== fs.realpathSync(dir)) {
      return releaseVersion(dir)
    }
    const [commit, date] = (await git(dir, 'log', '-1', `--format=%H${FIELD}%cI`, 'HEAD')).split(FIELD)
    return commit === undefined || date === undefined
      ? null
      : { commit, date: isoDate(date), release: productVersionOf(dir) }
  } catch {
    return releaseVersion(dir)
  }
}

const versions = new Map<string, Promise<SetiVersion | null>>()

/** The commit Seti started at, read once, so a checkout moved under it does not change it. */
export async function runningVersion(dir: string): Promise<SetiVersion | null> {
  const found = versions.get(dir)
  if (found !== undefined) {
    return found
  }
  const read = readVersion(dir)
  versions.set(dir, read)
  return read
}

/** Notes the running commit as a deploy, so the next one knows what it brought. */
export async function recordRunningVersion(dir: string): Promise<void> {
  const version = await runningVersion(dir)
  if (version !== null) {
    await changelogStore.recordDeploy(version.commit)
  }
}

const histories = new Map<string, Promise<Commit[]>>()

async function history(dir: string, head: string): Promise<Commit[]> {
  const key = `${dir}\n${head}`
  const found = histories.get(key)
  if (found !== undefined) {
    return found
  }
  const read =
    installedRelease(dir)?.commit === head
      ? Promise.resolve(installedHistory(dir))
      : readCommits(dir, head, CHANGELOG_LIMIT_MAX + 1).catch(() => [])
  histories.set(key, read)
  return read
}

/** Commits on the first-parent line after `base` up to `head`; null when git does not know `base`. */
async function since(dir: string, base: string, head: string): Promise<Set<string> | null> {
  if (installedRelease(dir)?.commit === head) {
    const commits = (await history(dir, head)).map((commit) => commit.commit)
    const at = commits.indexOf(base)
    return at === -1 ? null : new Set(commits.slice(0, at))
  }
  try {
    const out = await git(dir, 'rev-list', '--first-parent', `${base}..${head}`)
    return new Set(out.split('\n').filter((line) => line !== ''))
  } catch {
    return null
  }
}

/**
 * The newest `limit` commits of the running version. Entries after the previous deploy are
 * current; notable ones after the commit the user last saw, or else the current ones, are unseen.
 */
export async function readChangelog(dir: string, limit: number): Promise<Changelog> {
  const version = await runningVersion(dir)
  if (version === null) {
    return { version: null, unseen: 0, entries: [], has_more: false }
  }
  const [commits, previous, seen] = await Promise.all([
    history(dir, version.commit),
    changelogStore.previousDeploy(version.commit),
    changelogStore.seen(),
  ])
  const current = (previous === null ? null : await since(dir, previous, version.commit)) ?? new Set<string>()
  const after = (seen === null ? null : await since(dir, seen, version.commit)) ?? current
  const unseen = (commit: Commit) => commit.notable && after.has(commit.commit)
  return {
    version,
    unseen: commits.filter(unseen).length,
    entries: commits
      .slice(0, limit)
      .map((commit) => ({ ...commit, current: current.has(commit.commit), unseen: unseen(commit) })),
    has_more: commits.length > limit,
  }
}
