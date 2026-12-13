import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { errorText } from './error-text.js'

const USAGE = `Usage: seti db shape [--out <file>] [--env-file <file>]

Describes Seti's database without its data: per table the row count, per column the type, the
share of nulls, lengths, time formats and number ranges, and values only where they are Seti's own
words. It reads the database in one read-only snapshot, writes one JSON file
(SETI_HOME/db-shape-<yyyy-mm>.json unless --out names another) and sends nothing anywhere.
`

const say = (text: string) => process.stdout.write(`${text}\n`)

/** Loads the env file the service loads; variables already set in the shell win. */
function loadSettings(file: string | undefined): void {
  const home = process.env.SETI_HOME ?? path.join(os.homedir(), '.seti')
  const envFile = file ?? path.join(home, 'seti.env')
  if (fs.existsSync(envFile)) {
    process.loadEnvFile(envFile)
  }
}

async function shape(out: string | undefined): Promise<void> {
  const { DATABASE_URL, SETI_HOME } = await import('./config.js')
  const { connect } = await import('./pg.js')
  const { shapeSummary, takeShape } = await import('./db-shape.js')
  const db = connect(DATABASE_URL, 1)
  try {
    const taken = await takeShape(db)
    const base = process.env.SETI_CALLER_DIR ?? process.env.INIT_CWD ?? process.cwd()
    const file = path.resolve(base, out ?? path.join(SETI_HOME, `db-shape-${taken.shape.taken}.json`))
    fs.writeFileSync(file, `${JSON.stringify(taken.shape, null, 2)}\n`, { mode: 0o600 })
    say(`Wrote ${file}: ${shapeSummary(taken)}.`)
    say('It holds no data from the database; read it before you share it.')
  } finally {
    await db.end()
  }
}

async function main(argv: string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { out: { type: 'string' }, 'env-file': { type: 'string' }, help: { type: 'boolean' } },
  })
  if (positionals[0] !== 'shape' || values.help === true) {
    process.stdout.write(USAGE)
    process.exitCode = values.help === true ? 0 : 2
    return
  }
  loadSettings(values['env-file'])
  await shape(values.out)
}

try {
  await main(process.argv.slice(2))
} catch (e) {
  process.stderr.write(`db shape: ${errorText(e)}\n`)
  process.exitCode = 1
}
