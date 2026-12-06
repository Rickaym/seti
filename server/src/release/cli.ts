import fs from 'node:fs'
import path from 'node:path'
import { sectionOf, upgradeNotesBetween } from './notes.js'
import { planRelease, writeRelease } from './plan.js'

const USAGE = `Usage: pnpm release <command>
  plan               print the next release as JSON
  prepare [date]     write the next release's version and changelog section (date YYYY-MM-DD)
  notes <version>    print a released version's notes from CHANGELOG.md
  archive [dir]      build the release archive and SHA256SUMS in dir (default dist/release)
  pending <from> <to> <changelog>
                     print the upgrade notes of the releases after from up to to`

const root = path.resolve(import.meta.dirname, '../../..')
const DAY = /^\d{4}-\d{2}-\d{2}$/

function pending(from: string, to: string, file: string): number {
  const releases = upgradeNotesBetween(fs.readFileSync(file, 'utf8'), from, to)
  process.stdout.write('Upgrade notes\n')
  if (releases.length === 0) {
    process.stdout.write('  none\n')
  }
  for (const { version, notes } of releases) {
    const lines = notes.length === 0 ? ['none'] : notes
    process.stdout.write(
      lines.map((note, at) => `  ${at === 0 ? version.padEnd(8) : ' '.repeat(8)}  ${note}\n`).join(''),
    )
  }
  return 0
}

function usage(): number {
  process.stderr.write(`${USAGE}\n`)
  return 2
}

async function prepare(arg: string | undefined): Promise<number> {
  const date = arg ?? new Date().toISOString().slice(0, 10)
  if (!DAY.test(date)) {
    return usage()
  }
  const plan = await planRelease(root)
  if (plan.releasable) {
    writeRelease(root, plan, date)
  }
  process.stdout.write(`${plan.releasable ? plan.version : ''}\n`)
  return 0
}

function printNotes(arg: string | undefined): number {
  const section = arg === undefined ? null : sectionOf(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), arg)
  if (section === null) {
    process.stderr.write(`CHANGELOG.md has no section for ${arg ?? 'that version'}\n`)
    return 1
  }
  process.stdout.write(section)
  return 0
}

const COMMANDS: Record<string, (args: string[]) => Promise<number> | number> = {
  plan: async () => {
    const { commits, ...plan } = await planRelease(root)
    process.stdout.write(`${JSON.stringify({ ...plan, commits: commits.length })}\n`)
    return 0
  },
  prepare: async ([date]) => prepare(date),
  notes: ([version]) => printNotes(version),
  archive: async ([dir]) => {
    const { buildArchive } = await import('./archive.js')
    const { archive, sums } = await buildArchive(root, path.resolve(dir ?? path.join(root, 'dist', 'release')))
    process.stdout.write(`${archive}\n${sums}\n`)
    return 0
  },
  pending: ([from, to, file]) =>
    from === undefined || to === undefined || file === undefined ? usage() : pending(from, to, file),
}

const [command = '', ...args] = process.argv.slice(2)
process.exitCode = await (COMMANDS[command] ?? usage)(args)
