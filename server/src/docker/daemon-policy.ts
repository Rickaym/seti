import type { DockerGrant } from '@seti/shared'
import type { Found } from './containers.js'
import { daemonCall, OWNER_LABEL, ownedBy } from './daemon.js'
import type { RootVolume } from './mounts.js'
import { DockerRefusal, recordOf, textOf } from './refusal.js'
import type { Policy } from './routes.js'

const ownerFilter = (taskId: string) => encodeURIComponent(JSON.stringify({ label: [`${OWNER_LABEL}=${taskId}`] }))

async function inspected(path: string, socket: string): Promise<unknown> {
  const answer = await daemonCall('GET', path, undefined, socket)
  if (answer.status === 404) {
    return null
  }
  if (answer.status !== 200) {
    throw new DockerRefusal(`The Docker daemon answered ${String(answer.status)} to Seti's check`, 502)
  }
  return answer.body
}

async function found(path: string, socket: string, taskId: string, idField: string): Promise<Found | null> {
  const body = await inspected(path, socket)
  return body === null ? null : { id: textOf(recordOf(body)[idField]), owned: ownedBy(body, taskId) }
}

async function made(path: string, body: unknown, socket: string): Promise<void> {
  const answer = await daemonCall('POST', path, body, socket)
  if (answer.status !== 201 && answer.status !== 200) {
    const said = textOf(recordOf(answer.body).message)
    const message = said === '' ? `status ${String(answer.status)}` : said
    throw new DockerRefusal(`Seti could not prepare it: ${message}`, answer.status)
  }
}

/** The volume through which containers see one of the agent's folders, made on first use. */
async function rootVolume(volume: RootVolume, taskId: string, socket: string): Promise<void> {
  const existing = await inspected(`/volumes/${volume.name}`, socket)
  if (existing !== null) {
    const device = recordOf(recordOf(existing).Options).device
    if (!ownedBy(existing, taskId) || device !== volume.root) {
      throw new DockerRefusal(`The volume ${volume.name} exists and is not the one Seti made for ${volume.root}`)
    }
    return
  }
  await made(
    '/volumes/create',
    {
      Name: volume.name,
      Driver: 'local',
      DriverOpts: { type: 'none', o: 'bind', device: volume.root },
      Labels: { [OWNER_LABEL]: taskId },
    },
    socket,
  )
}

async function network(name: string, taskId: string, socket: string): Promise<void> {
  const existing = await found(`/networks/${name}`, socket, taskId, 'Id')
  if (existing !== null) {
    if (!existing.owned) {
      throw new DockerRefusal(`The network ${name} exists and is not this agent's`)
    }
    return
  }
  await made('/networks/create', { Name: name, Driver: 'bridge', Labels: { [OWNER_LABEL]: taskId } }, socket)
}

/** The policy of one agent's socket, answered from the daemon at `socket`. */
export function daemonPolicy(taskId: string, grant: () => DockerGrant, socket: string): Policy {
  return {
    taskId,
    get grant() {
      return grant()
    },
    lookup: {
      container: async (ref) => found(`/containers/${ref}/json`, socket, taskId, 'Id'),
      network: async (ref) => found(`/networks/${ref}`, socket, taskId, 'Id'),
      volume: async (name) => found(`/volumes/${name}`, socket, taskId, 'Name'),
      containers: async () => {
        const list = await inspected(`/containers/json?all=1&filters=${ownerFilter(taskId)}`, socket)
        return Array.isArray(list) ? list.length : 0
      },
    },
    image: async (ref) => inspected(`/images/${ref}/json`, socket),
    execContainer: async (id) => {
      const body = await inspected(`/exec/${id}/json`, socket)
      return body === null ? null : textOf(recordOf(body).ContainerID)
    },
    make: {
      rootVolume: async (volume) => rootVolume(volume, taskId, socket),
      volume: async (name) => made('/volumes/create', { Name: name, Labels: { [OWNER_LABEL]: taskId } }, socket),
      network: async (name) => network(name, taskId, socket),
    },
  }
}

/** The ports the agent's running containers publish on loopback. */
export async function publishedPorts(taskId: string, socket: string): Promise<number[]> {
  const list = await inspected(`/containers/json?filters=${ownerFilter(taskId)}`, socket)
  const ports = (Array.isArray(list) ? list : []).flatMap((entry) => {
    const published = recordOf(entry).Ports
    return (Array.isArray(published) ? published : []).flatMap((port) => {
      const { IP: ip, PublicPort: publicPort } = recordOf(port)
      return ip === '127.0.0.1' && typeof publicPort === 'number' ? [publicPort] : []
    })
  })
  return [...new Set(ports)].sort((a, b) => a - b)
}
