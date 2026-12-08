import { hostRefusal, isRecord } from '@seti/shared'
import { ownedBy } from './daemon.js'
import { refuse } from './refusal.js'

/** An image the daemon has, as Seti reads it to decide; null when it has none by that name. */
export type ImageLookup = (ref: string) => Promise<unknown>

const REF = /^[a-zA-Z0-9][a-zA-Z0-9._\-/:@]*$/

/** The registry host an image reference names, or null for Docker Hub. */
export function registryOf(ref: string): string | null {
  const first = ref.split('/')[0] ?? ''
  if (!ref.includes('/') || !(first.includes('.') || first.includes(':') || first === 'localhost')) {
    return null
  }
  return first.replace(/:\d+$/, '').toLowerCase()
}

export function checkRef(ref: string): string {
  if (!REF.test(ref) || ref.includes('..') || ref.length > 512) {
    return refuse(`the image reference ${ref}`)
  }
  return ref
}

/** A pull from a registry on this machine or its local network, which the daemon reaches as root. */
export function refuseLocalRegistry(ref: string): void {
  const host = registryOf(ref)
  if (host === null) {
    return
  }
  const why = host.startsWith('[') ? 'an address' : hostRefusal(host)
  if (why !== null) {
    refuse(`pulling from ${host}: the daemon would reach it from this machine itself`)
  }
}

const builtHere = (image: unknown) =>
  isRecord(image) && (!Array.isArray(image.RepoDigests) || image.RepoDigests.length === 0)

/**
 * Whether a name may point at an image the agent makes: free, or already the agent's own. A
 * pull may also replace an image pulled before, which a registry holds in the same form.
 */
export async function checkName(name: string, taskId: string, lookup: ImageLookup, pull = false): Promise<void> {
  const existing = await lookup(name)
  if (existing === null || ownedBy(existing, taskId)) {
    return
  }
  if (pull && !builtHere(existing)) {
    return
  }
  refuse(`replacing the image ${name}, which this agent did not make`)
}

/** Removing an image: only one the agent built. */
export async function checkRemove(name: string, taskId: string, lookup: ImageLookup): Promise<void> {
  const existing = await lookup(name)
  if (existing !== null && !ownedBy(existing, taskId)) {
    refuse(`removing the image ${name}, which this agent did not build`)
  }
}

/** The reference a pull writes: `fromImage` with its tag, `latest` when it names none. */
export function pullTarget(fromImage: string, tag: string | null): string {
  if (tag !== null && tag !== '') {
    return `${fromImage}${tag.startsWith('sha256:') ? '@' : ':'}${tag}`
  }
  const last = fromImage.split('/').at(-1) ?? ''
  return last.includes(':') || fromImage.includes('@') ? fromImage : `${fromImage}:latest`
}
