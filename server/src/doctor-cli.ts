import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import type { LaunchCanary } from '@seti/shared'
import { report, type Check } from './doctor.js'
import { errorText } from './error-text.js'
import { callSeti } from './local-api.js'

const USAGE = `Usage: pnpm seti:doctor [--env-file <file>]

Checks what Seti needs on this machine and prints a fix for each problem. It reads the settings
in SETI_HOME/seti.env (~/.seti/seti.env by default) like the service does, and never prints a
secret. Exits with 1 when something Seti needs is missing.
`

/** Loads the env file the service loads; variables already set in the shell win. */
function loadSettings(file: string | undefined): string | null {
  const home = process.env.SETI_HOME ?? path.join(os.homedir(), '.seti')
  const envFile = file ?? path.join(home, 'seti.env')
  if (!fs.existsSync(envFile)) {
    return null
  }
  process.loadEnvFile(envFile)
  return envFile
}

/** The launch canary, run by the running Seti: whether agents' sandboxes start their runtime. */
async function canaryChecks(): Promise<Check[]> {
  const { canaryCheck, CANARY_SECTION } = await import('./doctor-run.js')
  try {
    return [canaryCheck(await callSeti<LaunchCanary>('POST', '/system/canary', { trigger: 'doctor' }))]
  } catch (e) {
    const label = `Seti does not answer, so no agent's sandbox was started: ${errorText(e)}`
    return [{ section: CANARY_SECTION, state: 'info', label, fix: 'start Seti, then run seti doctor again' }]
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { 'env-file': { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help === true) {
    process.stdout.write(USAGE)
    return
  }
  const envFile = loadSettings(values['env-file'])
  process.stdout.write(`Seti doctor, settings from ${envFile ?? 'the environment only'}\n\n`)
  const run = await import('./doctor-run.js').catch((e: unknown) => {
    const label = `Seti cannot read its settings: ${errorText(e)}`
    const fix = `edit ${envFile ?? 'the environment'}; docs/setup.md lists every variable`
    process.stdout.write(report([{ section: 'Configuration', state: 'fail', label, fix }]))
    return null
  })
  if (run === null) {
    process.exitCode = 1
    return
  }
  const found = await run.hostChecks(canaryChecks)
  process.stdout.write(report(found))
  process.exitCode = found.some((check) => check.state === 'fail') ? 1 : 0
}

await main()
