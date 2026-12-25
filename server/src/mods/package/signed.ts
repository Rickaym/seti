import { createPublicKey, verify } from 'node:crypto'
import type { ModManifest } from '@seti/shared'
import { z } from 'zod'
import { packageHash } from './hash.js'

export const SIGNATURE_FILE = 'seti-signature.json'
const release = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/)
export const validRelease = (version: string) => release.safeParse(version).success
export function signaturePayload(manifest: ModManifest, hash: string) {
  return Buffer.from(JSON.stringify(['seti-integration-v1', manifest.id, manifest.version, manifest.seti, hash]))
}
const publisher = z.strictObject({ publicKey: z.base64(), minimum: release })
const envelope = z.strictObject({ signature: z.base64().length(88) })

/** The host pins each integration independently. Never accept a key supplied by the package. */
function pin(id: string) {
  const raw = process.env.SETI_INTEGRATION_PUBLISHERS
  if (raw === undefined) {
    return undefined
  }
  const pins = z.record(z.string(), publisher).parse(JSON.parse(raw))
  return Object.hasOwn(pins, id) ? pins[id] : undefined
}

function older(left: string, right: string): boolean {
  const rank = (v: string) =>
    v
      .split('.')
      .map((part) => part.padStart(9, '0'))
      .join('')
  return rank(left) < rank(right)
}

/** A signed update cannot silently undo a newer release or change a published version. */
export function releaseProblem(
  next: { version: string; hash: string },
  history: { version: string; hash: string }[],
): string | null {
  for (const previous of history) {
    if (older(next.version, previous.version) || (next.version === previous.version && previous.hash !== next.hash)) {
      return 'A signed update must advance the integration version. Use Roll back for a previously installed release.'
    }
  }
  return null
}

/** The signature covers the same manifest and exact file bytes that will be served.
 * The outer install hash also covers the detached signature, so it cannot be stripped in storage. */
export function signatureProblem(
  manifest: ModManifest,
  files: Map<string, Buffer>,
  bytes: Buffer | null,
): string | null {
  try {
    const trusted = pin(manifest.id)
    if (trusted === undefined) {
      return bytes === null ? null : 'No publisher is pinned for this signed integration'
    }
    if (bytes === null || files.has(SIGNATURE_FILE) || !manifest.categories.includes('integrations')) {
      return 'This integration requires a detached publisher signature'
    }
    if (!validRelease(manifest.version) || older(manifest.version, trusted.minimum)) {
      return 'This integration version is below the publisher minimum or invalid'
    }
    const key = createPublicKey({ key: Buffer.from(trusted.publicKey, 'base64'), type: 'spki', format: 'der' })
    const { signature } = envelope.parse(JSON.parse(bytes.toString('utf8')))
    const payload = signaturePayload(manifest, packageHash(files))
    if (key.asymmetricKeyType !== 'ed25519' || !verify(null, payload, key, Buffer.from(signature, 'base64'))) {
      return 'The integration signature does not match the pinned publisher and package'
    }
    files.set(SIGNATURE_FILE, bytes)
    return null
  } catch {
    return 'Invalid integration signature or SETI_INTEGRATION_PUBLISHERS configuration'
  }
}
