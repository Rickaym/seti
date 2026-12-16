import { isNotable, type ParsedCommit } from '../commits.js'
import { compareVersions } from './version.js'

/** What one release says: its version, day, mod API and the commits since the last one. */
export interface ReleaseSection {
  version: string
  /** The release day as YYYY-MM-DD. */
  date: string
  modApi: string
  commits: readonly ParsedCommit[]
  /** True for the first release, which has no commits of its own to list. */
  first: boolean
}

const UPGRADE_FOOTER = /^(?:Upgrade-note|BREAKING[ -]CHANGE):(.*)$/i
const BULLET = /^[*-] /
const FOOTER = /^[A-Za-z][\w-]*(?:: | #)/
const GROUPS = [
  { title: 'Features', types: new Set(['feat']) },
  { title: 'Fixes', types: new Set(['fix']) },
  { title: 'Performance', types: new Set(['perf']) },
] as const
const FIRST_RELEASE = 'The first versioned release of Seti. It lists what landed since versioning began.'
const TYPOGRAPHY = new Map<number, string>([
  [0x2018, "'"],
  [0x2019, "'"],
  [0x201c, '"'],
  [0x201d, '"'],
  [0x2013, '-'],
  [0x2014, '-'],
  [0x2026, '...'],
  [0xa0, ' '],
])

/** Text with typographic marks spelled in ASCII and any other non-ASCII character dropped. */
function ascii(text: string): string {
  return text.replace(/[^\x20-\x7e]/gu, (char) => TYPOGRAPHY.get(char.codePointAt(0) ?? 0) ?? '')
}

/**
 * The actions a commit asks of whoever upgrades: `Upgrade-note:` and `BREAKING CHANGE:` footers.
 * A footer runs on over the lines that follow it, up to a blank line, a bullet or another footer.
 */
export function upgradeNotes(body: string): string[] {
  const notes: string[][] = []
  let open: string[] | null = null
  for (const raw of body.split('\n')) {
    const text = raw.trim()
    const footer = UPGRADE_FOOTER.exec(text.replace(BULLET, ''))
    if (footer !== null) {
      open = [footer[1] ?? '']
      notes.push(open)
    } else if (open !== null && text !== '' && !BULLET.test(text) && !FOOTER.test(text)) {
      open.push(text)
    } else {
      open = null
    }
  }
  return notes.flatMap((lines) => {
    const note = ascii(lines.join(' ')).trim()
    return note === '' ? [] : [note]
  })
}

/** A commit's upgrade notes; a breaking change without a footer is noted by its description. */
function notesOf(commit: ParsedCommit): string[] {
  const notes = upgradeNotes(commit.body)
  return notes.length === 0 && commit.breaking ? [ascii(commit.description).trim()] : notes
}

function line(commit: ParsedCommit): string {
  const scope = commit.scope === null ? '' : `${commit.scope}: `
  const pr = commit.pr === null ? '' : ` (#${String(commit.pr)})`
  return `- ${ascii(scope + commit.description).trim()}${pr}`
}

function list(title: string, lines: string[]): string[] {
  return lines.length === 0 ? [] : [`### ${title}`, '', ...lines, '']
}

/** The changelog section of a release, in ASCII, grouped for readers. */
export function renderSection(section: ReleaseSection): string {
  const notable = section.commits.filter((commit) => isNotable(commit))
  const upgrade = [...new Set(section.commits.flatMap(notesOf))]
  const lines = [`## ${section.version} - ${section.date}`, '', `Mod API ${section.modApi}.`, '']
  if (section.first) {
    lines.push(FIRST_RELEASE, '')
  }
  lines.push(
    ...list(
      'Upgrade notes',
      upgrade.map((note) => `- ${note}`),
    ),
  )
  for (const group of GROUPS) {
    lines.push(...list(group.title, notable.filter((commit) => group.types.has(commit.type ?? '')).map(line)))
  }
  return `${lines.join('\n').trimEnd()}\n`
}

/** The body of a version's section in a changelog, without its heading; null when absent. */
export function sectionOf(changelog: string, version: string): string | null {
  const heading = `## ${version} `
  const start = changelog.split('\n').findIndex((text) => text.startsWith(heading))
  if (start === -1) {
    return null
  }
  const rest = changelog.split('\n').slice(start + 1)
  const end = rest.findIndex((text) => text.startsWith('## '))
  return `${(end === -1 ? rest : rest.slice(0, end)).join('\n').trim()}\n`
}

/** The changelog with a new section above the newest one, or at the end when it has none. */
export function prependSection(changelog: string, section: string): string {
  const lines = changelog.split('\n')
  const first = lines.findIndex((text) => text.startsWith('## '))
  if (first === -1) {
    return `${changelog.trimEnd()}\n\n${section}`
  }
  return [...lines.slice(0, first), ...section.trimEnd().split('\n'), '', ...lines.slice(first)].join('\n')
}

const HEADING = /^## (\d+\.\d+\.\d+) /

const newer = (a: string, b: string): boolean => compareVersions(a, b) > 0

/** The upgrade notes of every release after `from` up to `to`, oldest first. */
export function upgradeNotesBetween(
  changelog: string,
  from: string,
  to: string,
): { version: string; notes: string[] }[] {
  const versions = changelog.split('\n').flatMap((text) => HEADING.exec(text)?.[1] ?? [])
  return versions
    .filter((version) => newer(version, from) && !newer(version, to))
    .reverse()
    .map((version) => {
      const lines = (sectionOf(changelog, version) ?? '').split('\n')
      const start = lines.indexOf('### Upgrade notes')
      const rest = start === -1 ? [] : lines.slice(start + 1)
      const end = rest.findIndex((text) => text.startsWith('### '))
      const notes = (end === -1 ? rest : rest.slice(0, end)).filter((text) => text.startsWith('- '))
      return { version, notes: notes.map((text) => text.slice(2)) }
    })
}
