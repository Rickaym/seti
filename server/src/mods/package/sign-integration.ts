import { createPrivateKey, createPublicKey, sign, type KeyObject } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { MOD_PACKAGE_LIMITS } from '@seti/shared'
import { folderSource } from './read-folder.js'
import { SIGNATURE_FILE, signaturePayload, validRelease } from './signed.js'
import { readPackage, type PackageReader } from './validate.js'

/** Offline maintainer helper. Never imported by the host. */
export async function signIntegration(read: PackageReader, key: KeyObject) {
  if (key.type !== 'private' || key.asymmetricKeyType !== 'ed25519') {
    throw new Error('Provide an Ed25519 private key')
  }
  const pkg = await readPackage(read, new Set())
  const { manifest } = pkg
  if (
    pkg.files.has(SIGNATURE_FILE) ||
    !manifest.categories.includes('integrations') ||
    !validRelease(manifest.version)
  ) {
    throw new Error('Expected an unsigned integration with a canonical release version')
  }
  const signature = sign(null, signaturePayload(manifest, pkg.hash), key).toString('base64')
  const bytes = Buffer.from(JSON.stringify({ signature }))
  if (pkg.size + bytes.length > MOD_PACKAGE_LIMITS.totalBytes) {
    throw new Error('The signed package exceeds the size limit')
  }
  const publicKey = createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64')
  return { bytes, publishers: { [manifest.id]: { publicKey, minimum: manifest.version } } }
}

if (process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const dir = process.argv[2]
  if (dir === undefined || process.argv.length !== 3) {
    throw new Error('Give an absolute integration folder and supply a PEM private key on stdin')
  }
  const source = folderSource(dir)
  const result = await signIntegration(source.read, createPrivateKey(fs.readFileSync(0)))
  await fs.promises.writeFile(path.join(source.ref, SIGNATURE_FILE), result.bytes, { flag: 'wx' })
  process.stdout.write(`${JSON.stringify(result.publishers)}\n`)
}
