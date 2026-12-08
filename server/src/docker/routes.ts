import { prepareBuild, type PreparedBuild } from './build.js'
import { checkExec, checkUpdate, prepareCreate, type Scope } from './containers.js'
import { checkName, checkRef, checkRemove, pullTarget, refuseLocalRegistry, type ImageLookup } from './images.js'
import type { RootVolume } from './mounts.js'
import { checkEndpoint, checkNetworkCreate, checkVolumeCreate, withOwnerFilter } from './objects.js'
import { DockerRefusal, recordOf, refuse, textOf } from './refusal.js'

/** What Seti makes on the agent's behalf before a create it allowed. */
export interface Makers {
  rootVolume: (volume: RootVolume) => Promise<void>
  volume: (name: string) => Promise<void>
  network: (name: string) => Promise<void>
}

export interface Policy extends Scope {
  image: ImageLookup
  /** The container an exec runs in, or null when the daemon has no such exec. */
  execContainer: (id: string) => Promise<string | null>
  make: Makers
}

export interface DockerRequest {
  method: string
  /** The path without its API version prefix. */
  path: string
  query: URLSearchParams
  /** The JSON body, read only by routes that check one. */
  json: () => Promise<unknown>
}

export type Decision =
  | { kind: 'forward'; path: string; query: URLSearchParams; body?: Record<string, unknown> }
  | { kind: 'build'; build: PreparedBuild }

type Handler = (match: readonly string[], req: DockerRequest, policy: Policy) => Promise<Decision>

interface Route {
  methods: readonly string[]
  pattern: RegExp
  handle: Handler
}

const ID = '([a-zA-Z0-9][a-zA-Z0-9_.-]*)'
const IMAGE = '([a-zA-Z0-9][a-zA-Z0-9._\\-/:@]*)'

const pass = async (req: DockerRequest, path = req.path, query = req.query): Promise<Decision> =>
  Promise.resolve({ kind: 'forward', path, query })

const listed = async (req: DockerRequest, policy: Policy): Promise<Decision> =>
  pass(req, req.path, withOwnerFilter(req.query, policy.taskId))

const notFound = (what: string, ref: string) => new DockerRefusal(`No such ${what}: ${ref}`, 404)
const foreign = (what: string, ref: string) =>
  new DockerRefusal(`Seti's Docker access reaches only this agent's own objects; the ${what} ${ref} is not one of them`)

async function ownContainer(policy: Policy, ref: string): Promise<string> {
  const found = await policy.lookup.container(ref)
  if (found === null) {
    throw notFound('container', ref)
  }
  if (!found.owned) {
    throw foreign('container', ref)
  }
  return found.id
}

async function ownObject(policy: Policy, kind: 'network' | 'volume', ref: string): Promise<string> {
  const found = await policy.lookup[kind](ref)
  if (found === null) {
    throw notFound(kind, ref)
  }
  if (!found.owned) {
    throw foreign(kind, ref)
  }
  return found.id
}

const containerRoute: Handler = async ([id = '', rest = ''], req, policy) =>
  pass(req, `/containers/${await ownContainer(policy, id)}${rest}`)

async function create(req: DockerRequest, policy: Policy): Promise<Decision> {
  const prepared = await prepareCreate(await req.json(), policy)
  for (const root of prepared.roots) {
    await policy.make.rootVolume(root)
  }
  for (const name of prepared.volumes) {
    await policy.make.volume(name)
  }
  if (prepared.network !== null) {
    await policy.make.network(prepared.network)
  }
  return { kind: 'forward', path: req.path, query: req.query, body: prepared.body }
}

async function pull(req: DockerRequest, policy: Policy): Promise<Decision> {
  for (const key of req.query.keys()) {
    if (!['fromImage', 'tag', 'platform'].includes(key)) {
      refuse(`${key} on an image create; only pulls by name`)
    }
  }
  const from = checkRef(req.query.get('fromImage') ?? '')
  refuseLocalRegistry(from)
  await checkName(pullTarget(from, req.query.get('tag')), policy.taskId, policy.image, true)
  return pass(req)
}

async function tag([name = '']: readonly string[], req: DockerRequest, policy: Policy): Promise<Decision> {
  const repo = checkRef(req.query.get('repo') ?? '')
  await checkName(pullTarget(repo, req.query.get('tag')), policy.taskId, policy.image)
  return pass(req, `/images/${checkRef(name)}/tag`)
}

async function connect([id = '', verb = '']: readonly string[], req: DockerRequest, policy: Policy): Promise<Decision> {
  const network = await ownObject(policy, 'network', id)
  const body = recordOf(await req.json())
  checkEndpoint(body.EndpointConfig)
  const container = await ownContainer(policy, textOf(body.Container))
  return {
    kind: 'forward',
    path: `/networks/${network}/${verb}`,
    query: req.query,
    body: { ...body, Container: container },
  }
}

async function exec([id = '', rest = '']: readonly string[], req: DockerRequest, policy: Policy): Promise<Decision> {
  const container = await policy.execContainer(id)
  if (container === null) {
    throw notFound('exec instance', id)
  }
  await ownContainer(policy, container)
  return pass(req, `/exec/${id}${rest}`)
}

const objectRoute =
  (kind: 'network' | 'volume', base: string): Handler =>
  async ([id = ''], req, policy) =>
    pass(req, `${base}/${await ownObject(policy, kind, id)}`)

const route = (methods: string | readonly string[], pattern: string, handle: Handler): Route => ({
  methods: typeof methods === 'string' ? [methods] : methods,
  pattern: new RegExp(`^${pattern}$`),
  handle,
})

const CONTAINER_READS = '(/json|/top|/logs|/changes|/export|/stats|/archive)?'
const CONTAINER_ACTIONS = '(/start|/stop|/restart|/kill|/pause|/unpause|/wait|/resize|/rename|/attach)'

/** Every endpoint Seti's Docker access allows; any other method or path is refused. */
const ROUTES: readonly Route[] = [
  route(['GET', 'HEAD'], '/_ping', async (_m, req) => pass(req)),
  route('GET', '/(version|info)', async (_m, req) => pass(req)),
  route('GET', '/events', async (_m, req, policy) => listed(req, policy)),
  route('GET', '/containers/json', async (_m, req, policy) => listed(req, policy)),
  route('POST', '/containers/create', async (_m, req, policy) => create(req, policy)),
  route('POST', '/(?:containers|networks|volumes)/prune', async (_m, req, policy) => listed(req, policy)),
  route(['GET', 'HEAD'], `/containers/${ID}${CONTAINER_READS}`, containerRoute),
  route('PUT', `/containers/${ID}(/archive)`, containerRoute),
  route('POST', `/containers/${ID}${CONTAINER_ACTIONS}`, containerRoute),
  route('DELETE', `/containers/${ID}()`, containerRoute),
  route('POST', `/containers/${ID}/update`, async ([id = ''], req, policy) => ({
    kind: 'forward',
    path: `/containers/${await ownContainer(policy, id)}/update`,
    query: req.query,
    body: checkUpdate(await req.json(), policy.grant),
  })),
  route('POST', `/containers/${ID}/exec`, async ([id = ''], req, policy) => ({
    kind: 'forward',
    path: `/containers/${await ownContainer(policy, id)}/exec`,
    query: req.query,
    body: checkExec(await req.json()),
  })),
  route('POST', `/exec/${ID}(/start|/resize)`, exec),
  route('GET', `/exec/${ID}(/json)`, exec),
  route('GET', '/images/json', async (_m, req) => pass(req)),
  route('POST', '/images/create', async (_m, req, policy) => pull(req, policy)),
  route('GET', `/images/${IMAGE}/(json|history)`, async ([name = '', what = ''], req) =>
    pass(req, `/images/${checkRef(name)}/${what}`),
  ),
  route('POST', `/images/${IMAGE}/tag`, tag),
  route('DELETE', `/images/${IMAGE}`, async ([name = ''], req, policy) => {
    await checkRemove(checkRef(name), policy.taskId, policy.image)
    return pass(req)
  }),
  route('POST', '/build', async (_m, req, policy) =>
    Promise.resolve({ kind: 'build', build: prepareBuild(req.query, policy.taskId, policy.grant) }),
  ),
  route('GET', '/networks', async (_m, req, policy) => listed(req, policy)),
  route('POST', '/networks/create', async (_m, req, policy) => ({
    kind: 'forward',
    path: req.path,
    query: req.query,
    body: checkNetworkCreate(await req.json(), policy.taskId),
  })),
  route('POST', `/networks/${ID}/(connect|disconnect)`, connect),
  route(['GET', 'DELETE'], `/networks/${ID}`, objectRoute('network', '/networks')),
  route('GET', '/volumes', async (_m, req, policy) => listed(req, policy)),
  route('POST', '/volumes/create', async (_m, req, policy) => ({
    kind: 'forward',
    path: req.path,
    query: req.query,
    body: checkVolumeCreate(await req.json(), policy.taskId),
  })),
  route(['GET', 'DELETE'], `/volumes/${ID}`, objectRoute('volume', '/volumes')),
]

/** Docker's error for an endpoint Seti does not allow, in words the agent can act on. */
const unknownEndpoint = (method: string, path: string) =>
  new DockerRefusal(
    `Seti's Docker access does not allow ${method} ${path}: it reaches this agent's own containers, ` +
      'images, networks and volumes only, never swarm, plugins, secrets or system-wide changes',
  )

/** Decides one request: refuses it with a DockerRefusal, or says how to forward it. */
export async function decide(req: DockerRequest, policy: Policy): Promise<Decision> {
  if (req.path.includes('..') || req.path.includes('//') || /[^\x21-\x7e]/.test(req.path)) {
    return refuse(`the path ${req.path}`)
  }
  for (const entry of ROUTES) {
    const match = entry.pattern.exec(req.path)
    if (match !== null && entry.methods.includes(req.method)) {
      return entry.handle(match.slice(1), req, policy)
    }
  }
  throw unknownEndpoint(req.method, req.path)
}
