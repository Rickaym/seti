import type { DockerGrant } from '@seti/shared'
import { vi } from 'vitest'
import type { Found } from './containers.js'
import { OWNER_LABEL } from './daemon.js'
import type { DockerRequest, Policy } from './routes.js'

export const TASK = 'a1b2c3d4-task'
export const GRANT: DockerGrant = { roots: ['/work/proj'], hidden: [], memory_mb: 1024, cpu_percent: 200 }

/** What the fake daemon holds, by reference: whether the agent made each object. */
export interface FakeObjects {
  containers?: Record<string, Found>
  networks?: Record<string, Found>
  volumes?: Record<string, Found>
  images?: Record<string, unknown>
  execs?: Record<string, string>
  count?: number
}

/** An image as the daemon describes it, the agent's own or not, built here or pulled. */
export const image = (owned: boolean, pulled = false) => ({
  Config: { Labels: owned ? { [OWNER_LABEL]: TASK } : {} },
  RepoDigests: pulled ? ['busybox@sha256:abc'] : [],
})

/** A policy over a fake daemon, with the makers as mocks to check what Seti made first. */
export function fakePolicy(objects: FakeObjects = {}, grant: DockerGrant = GRANT) {
  const make = {
    rootVolume: vi.fn(async () => Promise.resolve()),
    volume: vi.fn(async () => Promise.resolve()),
    network: vi.fn(async () => Promise.resolve()),
  }
  const policy: Policy = {
    taskId: TASK,
    grant,
    lookup: {
      container: async (ref) => Promise.resolve(objects.containers?.[ref] ?? null),
      network: async (ref) => Promise.resolve(objects.networks?.[ref] ?? null),
      volume: async (name) => Promise.resolve(objects.volumes?.[name] ?? null),
      containers: async () => Promise.resolve(objects.count ?? 0),
    },
    image: async (ref) => Promise.resolve(objects.images?.[ref] ?? null),
    execContainer: async (id) => Promise.resolve(objects.execs?.[id] ?? null),
    make,
  }
  return { policy, make }
}

/** A request as the proxy hands it to the policy, from a URL with or without its API version. */
export function request(method: string, url: string, body: unknown = {}): DockerRequest {
  const [pathname = '', search = ''] = url.split('?')
  return {
    method,
    path: pathname.replace(/^\/v\d+\.\d+/, ''),
    query: new URLSearchParams(search),
    json: async () => Promise.resolve(body),
  }
}
