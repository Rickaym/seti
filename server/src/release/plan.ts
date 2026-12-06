import fs from 'node:fs'
import path from 'node:path'
import { MOD_API_VERSION } from '@seti/shared'
import { type Commit, readCommits } from '../commits.js'
import { git } from '../git.js'
import { productVersionOf } from '../product-version.js'
import { prependSection, renderSection } from './notes.js'
import { nextVersion, parseVersion, releaseBump } from './version.js'

/** The release the commits since the last tag make, or the first one when there is no tag yet. */
export interface ReleasePlan {
  version: string
  /** The tag the release gets, v and the version. */
  tag: string
  /** The last release's version; null before the first release. */
  previous: string | null
  first: boolean
  releasable: boolean
  commits: Commit[]
}

const TAG_MATCH = 'v[0-9]*.[0-9]*.[0-9]*'
const SCAN = 2000

const tagOf = (version: string): string => `v${version}`

/** The product version in the root package.json, the one place Seti's version lives. */
export function productVersion(dir: string): string {
  const version = productVersionOf(dir)
  if (version === null || parseVersion(version) === null) {
    throw new Error('The root package.json has no version of the form X.Y.Z')
  }
  return version
}

async function lastTag(dir: string): Promise<string | null> {
  try {
    return await git(dir, 'describe', '--tags', '--abbrev=0', `--match=${TAG_MATCH}`, 'HEAD')
  } catch {
    return null
  }
}

/** The commit that added CHANGELOG.md; the first release lists what landed after it. */
async function firstChangelog(dir: string): Promise<string> {
  const added = await git(dir, 'log', '--diff-filter=A', '--format=%H', '--', 'CHANGELOG.md')
  return added.split('\n').at(-1) ?? 'HEAD'
}

/** What the next release is: its version, the tag before it and the commits it brings. */
export async function planRelease(dir: string): Promise<ReleasePlan> {
  const tag = await lastTag(dir)
  if (tag === null) {
    const version = productVersion(dir)
    const commits = await readCommits(dir, `${await firstChangelog(dir)}..HEAD`, SCAN)
    return { version, tag: tagOf(version), previous: null, first: true, releasable: true, commits }
  }
  const previous = tag.slice(1)
  const commits = await readCommits(dir, `${tag}..HEAD`, SCAN)
  const bump = releaseBump(commits)
  const version = bump === null ? previous : nextVersion(previous, bump)
  return { version, tag: tagOf(version), previous, first: false, releasable: bump !== null, commits }
}

function rewrite(file: string, pattern: RegExp, version: string): void {
  const text = fs.readFileSync(file, 'utf8')
  if (!pattern.test(text)) {
    throw new Error(`No version to set in ${file}`)
  }
  fs.writeFileSync(
    file,
    text.replace(pattern, (_match, head: string, tail: string) => `${head}${version}${tail}`),
  )
}

/** Writes the release: the version in every file that states it, and its changelog section. */
export function writeRelease(dir: string, plan: ReleasePlan, date: string): void {
  rewrite(path.join(dir, 'package.json'), /^( {2}"version": ")[^"]*(")/m, plan.version)
  rewrite(path.join(dir, 'ea', 'pyproject.toml'), /^(version = ")[^"]*(")/m, plan.version)
  rewrite(path.join(dir, 'ea', 'uv.lock'), /^(name = "seti-ea"\nversion = ")[^"]*(")/m, plan.version)
  const file = path.join(dir, 'CHANGELOG.md')
  const section = renderSection({
    version: plan.version,
    date,
    modApi: MOD_API_VERSION,
    commits: plan.commits,
    first: plan.first,
  })
  fs.writeFileSync(file, prependSection(fs.readFileSync(file, 'utf8'), section))
}
