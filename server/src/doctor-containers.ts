import { DOCKER_UNAVAILABLE, type DockerUnavailable } from '@seti/shared'
import { engineHost } from './containers/prereqs.js'
import type { Check } from './doctor.js'
import { detectScopeHost } from './memory-scope.js'

const SECTION = 'Containers'

const FIXES: Record<Exclude<DockerUnavailable, 'unsandboxed'>, string> = {
  no_uidmap: 'sudo apt-get install uidmap',
  no_subids: 'sudo usermod --add-subuids 100000-165535 --add-subgids 100000-165535 "$USER"',
  no_engine: 'install Docker Engine (docs/setup.md, Containers); its system daemon may stay stopped',
  no_scopes: 'scripts/install.sh --service',
}

/**
 * Whether agents can get a container engine of their own: the setuid id mappers, the user's
 * subordinate ranges, the engine's programs and systemd user scopes. Missing parts are info,
 * since the Docker switch is off by default and shows the same reason.
 */
export async function containerChecks(): Promise<Check[]> {
  if (process.platform !== 'linux') {
    return [{ section: SECTION, state: 'info', label: 'agent containers need Linux' }]
  }
  let { missing } = engineHost()
  if (missing === null && (await detectScopeHost()) === null) {
    missing = 'no_scopes'
  }
  if (missing !== null && missing !== 'unsandboxed') {
    const label = `the per-agent Docker switch is unavailable: ${DOCKER_UNAVAILABLE[missing]}`
    return [{ section: SECTION, state: 'info', label, fix: FIXES[missing] }]
  }
  return [
    {
      section: SECTION,
      state: 'ok',
      label: 'agents can run a container engine of their own (uidmap, subids, Docker Engine)',
    },
  ]
}
