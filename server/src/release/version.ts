import { isNotable, type ParsedCommit } from '../commits.js'

/** How far a release moves the version: breaking changes, features, or fixes and speed-ups. */
type Bump = 'major' | 'minor' | 'patch'

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const RANK: Record<Bump, number> = { patch: 1, minor: 2, major: 3 }

/** The three numbers of a plain X.Y.Z version; null for anything else, pre-releases included. */
export function parseVersion(text: string): [number, number, number] | null {
  const match = SEMVER.exec(text.trim())
  return match === null ? null : [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** The bump one commit asks for; upkeep such as chore, docs, test, refactor or ci asks for none. */
function bumpOf(commit: Pick<ParsedCommit, 'type' | 'scope' | 'breaking'>): Bump | null {
  if (commit.breaking && commit.type !== null) {
    return 'major'
  }
  if (!isNotable(commit)) {
    return null
  }
  return commit.type === 'feat' ? 'minor' : 'patch'
}

/** The largest bump among the commits, or null when none of them makes a release. */
export function releaseBump(commits: readonly Pick<ParsedCommit, 'type' | 'scope' | 'breaking'>[]): Bump | null {
  let best: Bump | null = null
  for (const commit of commits) {
    const bump = bumpOf(commit)
    if (bump !== null && (best === null || RANK[bump] > RANK[best])) {
      best = bump
    }
  }
  return best
}

/** The version after `current`; before 1.0 a breaking change moves the minor number only. */
export function nextVersion(current: string, bump: Bump): string {
  const parts = parseVersion(current)
  if (parts === null) {
    throw new Error(`${current} is not a version of the form X.Y.Z`)
  }
  const [major, minor, patch] = parts
  const effective = bump === 'major' && major === 0 ? 'minor' : bump
  switch (effective) {
    case 'major':
      return `${String(major + 1)}.0.0`
    case 'minor':
      return `${String(major)}.${String(minor + 1)}.0`
    case 'patch':
      return `${String(major)}.${String(minor)}.${String(patch + 1)}`
  }
}

/** Orders X.Y.Z versions oldest first; anything else sorts before every version. */
export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a) ?? [-1, -1, -1]
  const y = parseVersion(b) ?? [-1, -1, -1]
  for (const at of [0, 1, 2] as const) {
    if (x[at] !== y[at]) {
      return x[at] - y[at]
    }
  }
  return 0
}
