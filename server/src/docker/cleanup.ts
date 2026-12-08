import { isRecord } from '@seti/shared'
import { daemonCall, daemonReachable, daemonSocket, OWNER_LABEL } from './daemon.js'

/** What removing an agent's Docker objects took away, by kind. */
export interface DockerRemoval {
  containers: number
  networks: number
  volumes: number
  images: number
}

const filter = (taskId: string) => encodeURIComponent(JSON.stringify({ label: [`${OWNER_LABEL}=${taskId}`] }))

async function ids(path: string, field: string, socket: string): Promise<string[]> {
  const answer = await daemonCall('GET', path, undefined, socket)
  const list = isRecord(answer.body) && Array.isArray(answer.body.Volumes) ? answer.body.Volumes : answer.body
  return (Array.isArray(list) ? list : []).flatMap((entry) =>
    isRecord(entry) && typeof entry[field] === 'string' ? [entry[field]] : [],
  )
}

async function removeEach(paths: readonly string[], socket: string): Promise<number> {
  let removed = 0
  for (const path of paths) {
    const answer = await daemonCall('DELETE', path, undefined, socket).catch(() => null)
    if (answer !== null && answer.status < 300) {
      removed += 1
    }
  }
  return removed
}

/**
 * Removes every container, network, volume and image that carries the agent's label, with the
 * containers' anonymous volumes; nothing without that label. Removing a folder volume leaves the
 * folder as it is.
 */
export async function removeAgentDocker(taskId: string, socket = daemonSocket()): Promise<DockerRemoval> {
  const none = { containers: 0, networks: 0, volumes: 0, images: 0 }
  if (!(await daemonReachable(socket))) {
    return none
  }
  const by = filter(taskId)
  const containers = await ids(`/containers/json?all=1&filters=${by}`, 'Id', socket)
  const removedContainers = await removeEach(
    containers.map((id) => `/containers/${id}?force=1&v=1`),
    socket,
  )
  const networks = await ids(`/networks?filters=${by}`, 'Id', socket)
  const volumes = await ids(`/volumes?filters=${by}`, 'Name', socket)
  const images = await ids(`/images/json?filters=${by}`, 'Id', socket)
  return {
    containers: removedContainers,
    networks: await removeEach(
      networks.map((id) => `/networks/${id}`),
      socket,
    ),
    volumes: await removeEach(
      volumes.map((name) => `/volumes/${name}`),
      socket,
    ),
    images: await removeEach(
      images.map((id) => `/images/${id}`),
      socket,
    ),
  }
}
