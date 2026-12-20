import { harnessReport } from './harness-report.js'
import { connect } from './pg.js'

async function run() {
  const url = process.env.SETI_DATABASE_URL
  if (url === undefined || url === '') {
    process.stderr.write('Set SETI_DATABASE_URL to the database to inspect.\n')
    return 2
  }
  const pool = connect(url, 1)
  try {
    process.stdout.write(`${JSON.stringify(await harnessReport(pool), null, 2)}\n`)
    return 0
  } finally {
    await pool.end()
  }
}
process.exitCode = await run().catch(() => {
  process.stderr.write('Could not read the harness report. Check database access and schema.\n')
  return 1
})
