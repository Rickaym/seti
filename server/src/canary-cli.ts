import { CANARY_TRIGGERS, type CanaryTrigger } from '@seti/shared'
import { errorText } from './error-text.js'
import { sayCanary } from './local-api.js'

const USAGE = `Usage: pnpm --dir server run canary <${CANARY_TRIGGERS.join('|')}>

Has the running Seti start the runtime in the sandbox of one idle agent of each sandbox shape,
as a turn would, with no model call, and prints the outcome. Exits with 1 when an agent could not
start or Seti did not answer; a host without a sandbox and a Seti with no agent to start pass.
`

const isTrigger = (value: string | undefined): value is CanaryTrigger =>
  CANARY_TRIGGERS.some((trigger) => trigger === value)

async function main(args: readonly string[]): Promise<number> {
  const [trigger] = args
  if (!isTrigger(trigger)) {
    process.stdout.write(USAGE)
    return 2
  }
  try {
    const canary = await sayCanary(trigger, [], (line) => process.stdout.write(`${line}\n`))
    return canary.state === 'failed' ? 1 : 0
  } catch (e) {
    process.stderr.write(`The launch check could not run: ${errorText(e)}\n`)
    return 1
  }
}

process.exitCode = await main(process.argv.slice(2))
