import fs from 'node:fs'
import path from 'node:path'
import { buildArchive } from './archive.js'
import { sectionOf } from './notes.js'
import { planRelease, writeRelease } from './plan.js'

const USAGE = `Usage: pnpm release <command>
  plan               print the next release as JSON
  prepare [date]     write the next release's version and changelog section (date YYYY-MM-DD)
  notes <version>    print a released version's notes from CHANGELOG.md
  archive [dir]      build the release archive and SHA256SUMS in dir (default dist/release)`

const root = path.resolve(import.meta.dirname, '../../..')
const DAY = /^\d{4}-\d{2}-\d{2}$/

async function main([command, arg]: string[]): Promise<number> {
  switch (command ?? '') {
    case 'plan': {
      const { commits, ...plan } = await planRelease(root)
      process.stdout.write(`${JSON.stringify({ ...plan, commits: commits.length })}\n`)
      return 0
    }
    case 'prepare': {
      const date = arg ?? new Date().toISOString().slice(0, 10)
      if (!DAY.test(date)) {
        process.stderr.write(`${USAGE}\n`)
        return 2
      }
      const plan = await planRelease(root)
      if (plan.releasable) {
        writeRelease(root, plan, date)
      }
      process.stdout.write(`${plan.releasable ? plan.version : ''}\n`)
      return 0
    }
    case 'notes': {
      const notes = arg === undefined ? null : sectionOf(fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8'), arg)
      if (notes === null) {
        process.stderr.write(`CHANGELOG.md has no section for ${arg ?? 'that version'}\n`)
        return 1
      }
      process.stdout.write(notes)
      return 0
    }
    case 'archive': {
      const { archive, sums } = await buildArchive(root, path.resolve(arg ?? path.join(root, 'dist', 'release')))
      process.stdout.write(`${archive}\n${sums}\n`)
      return 0
    }
    default:
      process.stderr.write(`${USAGE}\n`)
      return 2
  }
}

process.exitCode = await main(process.argv.slice(2))
