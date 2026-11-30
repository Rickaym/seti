import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

const USAGE = `Usage: pnpm pilot:call [--target desktop|android] [--scenario <name>] [--app <checkout>]

Runs live EA call pilots: a private Seti and EA, real Chromium and WebRTC, local speech to text
and text to speech, and checks each scenario from evidence. Results go to
~/.cache/seti-pilot/runs/<time>/. See docs/pilot.md.

  --target    desktop (default) or android (needs a running emulator, see docs/pilot.md)
  --scenario  one scenario by name, such as answer, hidden-30s or drop-40s
  --app       the checkout whose Seti, EA and UI build to run (default: this one)
  --public-host, --public-port
              android: a public HTTPS hostname of yours that forwards to this loopback port
  --unverified
              android: the asset links do not name the app, as on a server Google cannot reach
`

const REPO = path.join(import.meta.dirname, '..')
// eslint-disable-next-line sonarjs/no-hardcoded-ip -- the Android emulator's fixed alias for this host
const EMULATOR_HOST = '10.0.2.2'
const { values } = parseArgs({
  options: {
    target: { type: 'string', default: 'desktop' },
    scenario: { type: 'string' },
    app: { type: 'string' },
    'public-host': { type: 'string' },
    'public-port': { type: 'string' },
    unverified: { type: 'boolean', default: false },
    help: { type: 'boolean', default: false },
  },
})

if (values.help) {
  process.stdout.write(USAGE)
  process.exit(0)
}
if (values.target !== 'desktop' && values.target !== 'android') {
  process.stderr.write(USAGE)
  process.exit(2)
}

if ((values['public-host'] === undefined) !== (values['public-port'] === undefined)) {
  process.stderr.write('--public-host and --public-port go together.\n')
  process.exit(2)
}

const app = path.resolve(values.app ?? REPO)
if (!fs.existsSync(path.join(app, 'ui', 'dist', 'index.html'))) {
  process.stderr.write(`No UI build in ${app}; run pnpm build there first.\n`)
  process.exit(2)
}

const args = ['exec', 'playwright', 'test', '-c', 'pilot/pilot.config.ts', '--project', values.target]
if (values.scenario !== undefined) {
  args.push('--grep', `(^| )${values.scenario}: `)
}
const onScreen = process.env.DISPLAY !== undefined && process.env.DISPLAY !== ''
const hasXvfb = spawnSync('xvfb-run', ['--help'], { stdio: 'ignore' }).error === undefined
const [command, argv] = onScreen || !hasXvfb ? ['pnpm', args] : ['xvfb-run', ['-a', 'pnpm', ...args]]
if (!onScreen && !hasXvfb) {
  process.stderr.write('No display and no xvfb-run: Chromium runs headless, where tabs never hide.\n')
}
const run = spawnSync(command, argv, {
  cwd: path.join(REPO, 'e2e'),
  stdio: 'inherit',
  env: {
    ...process.env,
    SETI_PILOT_APP: app,
    ...(values.target === 'android' ? { SETI_PILOT_ICE_ADDRESS: EMULATOR_HOST } : {}),
    ...(values['public-host'] === undefined ? {} : { SETI_PILOT_PUBLIC_HOST: values['public-host'] }),
    ...(values['public-port'] === undefined ? {} : { SETI_PILOT_PUBLIC_PORT: values['public-port'] }),
    ...(values.unverified ? { SETI_PILOT_UNVERIFIED: '1' } : {}),
  },
})
process.exit(run.status ?? 1)
