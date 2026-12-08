import { isRecord, type DockerGrant } from '@seti/shared'
import { OWNER_LABEL } from './daemon.js'
import { onbuildRefusal, readDockerfile } from './dockerfile.js'
import { checkName, checkRef, refuseLocalRegistry, type ImageLookup } from './images.js'
import { DockerRefusal, recordOf, refuse } from './refusal.js'

/** Query parameters of a classic build that act inside the build only. */
const PLAIN = new Set([
  'dockerfile',
  't',
  'extrahosts',
  'q',
  'nocache',
  'cachefrom',
  'rm',
  'forcerm',
  'cpushares',
  'cpusetcpus',
  'cpusetmems',
  'shmsize',
  'buildargs',
  'platform',
  'target',
  'ulimits',
  'squash',
])
const CHECKED = new Set(['labels', 'networkmode', 'version', 'pull', 'memory', 'memswap', 'cpuperiod', 'cpuquota'])
const NETWORKS = new Set(['', 'default', 'bridge', 'none'])
const MIB = 1024 * 1024
const PERIOD = 100_000

/** A classic build as Seti forwards it, and what it reads to decide on its context. */
export interface PreparedBuild {
  query: URLSearchParams
  tags: string[]
  dockerfile: string
  buildArgs: Record<string, string>
}

function jsonParam(query: URLSearchParams, name: string): Record<string, unknown> {
  const raw = query.get(name)
  if (raw === null || raw === '') {
    return {}
  }
  try {
    return recordOf(JSON.parse(raw) as unknown)
  } catch {
    return refuse(`the ${name} it could not read`)
  }
}

const truthy = (value: string | null) => value !== null && !['', '0', 'false'].includes(value.toLowerCase())

function checkQuery(query: URLSearchParams): void {
  for (const key of query.keys()) {
    if (!PLAIN.has(key) && !CHECKED.has(key)) {
      refuse(`the build option ${key}`)
    }
  }
  const version = query.get('version') ?? '1'
  if (version !== '1') {
    refuse('BuildKit builds: set DOCKER_BUILDKIT=0 and build with the classic builder')
  }
  if (!NETWORKS.has(query.get('networkmode') ?? '')) {
    refuse(`builds on the network ${String(query.get('networkmode'))}`)
  }
  if (truthy(query.get('pull'))) {
    refuse('pulling during a build; pull the base images first with docker pull')
  }
}

/** Checks a classic build's options and holds it to the agent's label and caps. */
export function prepareBuild(input: URLSearchParams, taskId: string, grant: DockerGrant): PreparedBuild {
  checkQuery(input)
  const query = new URLSearchParams(input)
  query.set('labels', JSON.stringify({ ...jsonParam(input, 'labels'), [OWNER_LABEL]: taskId }))
  if (grant.memory_mb !== null) {
    const asked = Number(input.get('memory') ?? 0)
    const memory = asked > 0 ? Math.min(asked, grant.memory_mb * MIB) : grant.memory_mb * MIB
    query.set('memory', String(memory))
    query.set('memswap', String(memory))
  }
  query.delete('cpuperiod')
  query.delete('cpuquota')
  if (grant.cpu_percent !== null) {
    query.set('cpuperiod', String(PERIOD))
    query.set('cpuquota', String(grant.cpu_percent * (PERIOD / 100)))
  }
  const buildArgs = Object.fromEntries(
    Object.entries(jsonParam(input, 'buildargs')).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  )
  return {
    query,
    tags: input.getAll('t').map(checkRef),
    dockerfile: input.get('dockerfile') ?? 'Dockerfile',
    buildArgs,
  }
}

/** Every name the build tags must be free or the agent's own image. */
export async function checkTags(tags: readonly string[], taskId: string, lookup: ImageLookup): Promise<void> {
  for (const tag of tags) {
    await checkName(tag.includes(':') || tag.includes('@') ? tag : `${tag}:latest`, taskId, lookup)
  }
}

const triggersOf = (image: unknown): string[] => {
  const config = isRecord(image) ? recordOf(image.Config) : {}
  return Array.isArray(config.OnBuild) ? config.OnBuild.filter((line): line is string => typeof line === 'string') : []
}

/**
 * Decides on the Dockerfiles a context holds: none may ADD a URL, and each base image must be on
 * this machine already, with no ONBUILD trigger that does.
 */
export async function checkDockerfiles(
  dockerfiles: readonly string[],
  buildArgs: Readonly<Record<string, string>>,
  lookup: ImageLookup,
): Promise<void> {
  if (dockerfiles.length === 0) {
    throw new DockerRefusal("Seti's Docker access found no Dockerfile in the build context")
  }
  for (const text of dockerfiles) {
    const reading = readDockerfile(text, buildArgs)
    if (reading.refusal !== null) {
      refuse(reading.refusal)
    }
    for (const base of reading.bases) {
      checkRef(base)
      refuseLocalRegistry(base)
      const image = await lookup(base)
      if (image === null) {
        refuse(`building on ${base} before it is on this machine; run docker pull ${base} first`)
      }
      const refusal = onbuildRefusal(triggersOf(image))
      if (refusal !== null) {
        refuse(`the ONBUILD trigger of ${base}: ${refusal}`)
      }
    }
  }
}
