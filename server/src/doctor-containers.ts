import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { binaryPath } from './binaries.js'
import { SANDBOX_ROOT } from './config.js'
import { diskRoom, wholeGb } from './containers/budget.js'
import { ENGINE_BINARIES, SUBID_COUNT, subidSlices } from './containers/prereqs.js'
import type { Check } from './doctor.js'
import { detectScopeHost } from './memory-scope.js'

const SECTION = 'Containers'

/** Where the docker CLI looks for its compose and buildx plugins besides the agent's own folder. */
const PLUGIN_DIRS = [
  '/usr/local/lib/docker/cli-plugins',
  '/usr/local/libexec/docker/cli-plugins',
  '/usr/lib/docker/cli-plugins',
  '/usr/libexec/docker/cli-plugins',
]

/** What shows a system Docker Engine install, whose binaries the agents' engines reuse. */
const SYSTEM_DOCKER = ['/lib/systemd/system/docker.service', '/usr/lib/systemd/system/docker.service']

const readText = (file: string) => {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** The first id past every range in a subordinate id file, where a new grant overlaps no one's. */
function nextFreeId(text: string): number {
  let next = 100_000
  for (const line of text.split('\n')) {
    const [, start, count] = line.split(':').map(Number)
    if (start !== undefined && count !== undefined && Number.isSafeInteger(start + count)) {
      next = Math.max(next, start + count)
    }
  }
  return next
}

function setuidRoot(file: string | null): boolean {
  if (file === null) {
    return false
  }
  const stat = fs.statSync(file)
  return stat.uid === 0 && (stat.mode & 0o4000) !== 0
}

function mapperCheck(): Check {
  const helpers = ['newuidmap', 'newgidmap'].map((name) => binaryPath(name))
  if (helpers.every(setuidRoot)) {
    return { section: SECTION, state: 'ok', label: `id mappers, setuid root: ${helpers.join(', ')}` }
  }
  const label = 'the uidmap package is missing: newuidmap and newgidmap map an engine its ids'
  return { section: SECTION, state: 'info', label, fix: 'sudo apt-get install uidmap' }
}

function slicesCheck(): Check {
  const { username, uid } = os.userInfo()
  const user = { name: username, id: uid }
  const [uids = [], gids = []] = ['/etc/subuid', '/etc/subgid'].map((file) => subidSlices(readText(file), user))
  const slots = Math.min(uids.length, gids.length)
  const next = Math.max(nextFreeId(readText('/etc/subuid')), nextFreeId(readText('/etc/subgid')))
  const range = `${String(next)}-${String(next + SUBID_COUNT - 1)}`
  const fix = `sudo usermod --add-subuids ${range} --add-subgids ${range} "$USER"`
  if (slots === 0) {
    const label = `no subordinate id range of ${String(SUBID_COUNT)} for ${username} in /etc/subuid and /etc/subgid`
    return { section: SECTION, state: 'info', label, fix }
  }
  const allows = slots === 1 ? 'one Docker agent at a time' : `${String(slots)} Docker agents at a time`
  const label = `${String(slots * SUBID_COUNT)} subordinate ids for ${username}: ${allows}`
  return { section: SECTION, state: 'ok', label, ...(slots === 1 ? { fix: `for one more agent: ${fix}` } : {}) }
}

function binariesCheck(): Check {
  const found = ENGINE_BINARIES.map((name) => ({ name, at: binaryPath(name) }))
  const missing = found.filter((each) => each.at === null).map((each) => each.name)
  if (missing.length > 0) {
    const label = `engine programs missing from PATH: ${missing.join(', ')}`
    return { section: SECTION, state: 'info', label, fix: 'install Docker Engine (docs/setup.md, Containers)' }
  }
  const dirs = [...new Set(found.map((each) => path.dirname(each.at ?? '')))].join(', ')
  const system = SYSTEM_DOCKER.some((file) => fs.existsSync(file))
  const source = system ? "this host's Docker Engine install; its daemon, socket and images stay unused" : 'PATH'
  const label = `${ENGINE_BINARIES.join(', ')} from ${dirs}, reused from ${source}`
  return { section: SECTION, state: 'ok', label }
}

function pluginsCheck(): Check {
  const plugins = ['docker-compose', 'docker-buildx'].map((name) => ({
    name,
    at: PLUGIN_DIRS.map((dir) => path.join(dir, name)).find((file) => fs.existsSync(file)) ?? null,
  }))
  const missing = plugins.filter((each) => each.at === null).map((each) => each.name)
  if (missing.length > 0) {
    const label = `docker CLI plugins missing: ${missing.join(', ')}, looked for in ${PLUGIN_DIRS.join(', ')}`
    const fix = 'sudo apt-get install docker-compose-plugin docker-buildx-plugin'
    return { section: SECTION, state: 'info', label, fix }
  }
  return { section: SECTION, state: 'ok', label: `compose and buildx: ${plugins.map((each) => each.at).join(', ')}` }
}

async function scopesCheck(): Promise<Check> {
  if ((await detectScopeHost()) !== null) {
    return { section: SECTION, state: 'ok', label: "systemd user scopes hold each engine to its agent's caps" }
  }
  const label = "no systemd user scopes to hold an engine to its agent's caps"
  return { section: SECTION, state: 'info', label, fix: 'scripts/install.sh --service' }
}

/** The nearest folder of `dir` that exists, so a fresh install reads the disk it will use. */
function existingAncestor(dir: string): string {
  return fs.existsSync(dir) || path.dirname(dir) === dir ? dir : existingAncestor(path.dirname(dir))
}

function floorCheck(): Check {
  const room = diskRoom(existingAncestor(SANDBOX_ROOT))
  if (room === null) {
    return { section: SECTION, state: 'info', label: `cannot read the free space of the disk under ${SANDBOX_ROOT}` }
  }
  const has = `the disk under ${SANDBOX_ROOT} has ${wholeGb(room.free)} GB free`
  const label = `${has}; agents' Docker engines stop under ${wholeGb(room.floor)} GB free on it`
  return room.free >= room.floor
    ? { section: SECTION, state: 'ok', label }
    : { section: SECTION, state: 'info', label, fix: 'free space on that disk (Settings, Storage)' }
}

/**
 * Whether agents can get a container engine of their own, one line per part: the setuid id
 * mappers, the user's subordinate ranges and how many agents they allow, the engine's programs
 * and where they come from, the CLI plugins, systemd user scopes and the free space of the disk
 * that holds the engines' storage. Missing parts are info, since the Docker switch is off by
 * default and shows the same reason.
 */
export async function containerChecks(): Promise<Check[]> {
  if (process.platform !== 'linux') {
    return [{ section: SECTION, state: 'info', label: 'agent containers need Linux' }]
  }
  return [mapperCheck(), slicesCheck(), binariesCheck(), pluginsCheck(), await scopesCheck(), floorCheck()]
}
