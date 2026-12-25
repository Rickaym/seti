import { generateKeyPairSync, sign } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { storedSignatureProblem } from '../installed.js'
import { packageHash } from './hash.js'
import { signIntegration } from './sign-integration.js'
import { releaseProblem, SIGNATURE_FILE } from './signed.js'
import { mapReader, readPackage } from './validate.js'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const env = 'SETI_INTEGRATION_PUBLISHERS'
const pin = { publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'), minimum: '1.2.0' }
function artifact(version = '1.10.0', seti = '^1.1') {
  const manifest = {
    id: 'demo',
    name: 'Demo',
    version,
    seti,
    categories: ['integrations'],
    description: 'Demo integration',
    capabilities: [],
  }
  const files = new Map([
    ['seti-mod.json', Buffer.from(JSON.stringify(manifest))],
    ['README.md', Buffer.from('Demo')],
  ])
  const payload = JSON.stringify(['seti-integration-v1', 'demo', version, seti, packageHash(files)])
  const signature = sign(null, Buffer.from(payload), privateKey).toString('base64')
  files.set(SIGNATURE_FILE, Buffer.from(JSON.stringify({ signature })))
  return files
}
const load = async (files: Map<string, Buffer>) => readPackage(mapReader(files), new Set())
describe('signed integration releases', () => {
  beforeEach(() => {
    vi.stubEnv(env, JSON.stringify({ demo: pin }))
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })
  it('signs offline and verifies through the normal package loader', async () => {
    vi.stubEnv(env, undefined)
    const files = artifact()
    const expected = files.get(SIGNATURE_FILE)
    files.delete(SIGNATURE_FILE)
    const { bytes, publishers } = await signIntegration(mapReader(files), privateKey)
    expect(bytes).toEqual(expected)
    vi.stubEnv(env, JSON.stringify(publishers))
    files.set(SIGNATURE_FILE, bytes)
    await expect(load(files)).resolves.toMatchObject({ hash: packageHash(files) })
    await expect(signIntegration(mapReader(files), privateKey)).rejects.toThrow(/unsigned/)
  })
  it('pins the full artifact including the detached signature', async () => {
    const files = artifact()
    expect((await load(files)).hash).toBe(packageHash(files))
  })
  it('rechecks trust and derived execution metadata before starting a stored version', async () => {
    const pkg = await load(artifact())
    const stored = {
      mod_id: 'demo',
      version: pkg.manifest.version,
      script_hashes: pkg.scriptHashes,
      source_ref: null,
      fetched_at: '',
      ran_at: null,
      ...pkg,
    }
    expect(await storedSignatureProblem(stored)).toBeNull()
    expect(
      await storedSignatureProblem({ ...stored, manifest: { ...pkg.manifest, capabilities: [{ name: 'storage' }] } }),
    ).toMatch(/metadata/)
    expect(await storedSignatureProblem({ ...stored, script_hashes: { extra: ['unknown'] } })).toMatch(/metadata/)
    vi.stubEnv(env, JSON.stringify({ demo: { ...pin, minimum: '2.0.0' } }))
    expect(await storedSignatureProblem(stored)).toMatch(/minimum/)
    vi.stubEnv(env, undefined)
    expect(await storedSignatureProblem(stored)).toMatch(/publisher/)
  })
  it('rejects changed payloads and stripped signatures while preserving ordinary mods', async () => {
    const files = artifact()
    files.set('README.md', Buffer.from('changed'))
    await expect(load(files)).rejects.toThrow(/signature/)
    files.delete(SIGNATURE_FILE)
    await expect(load(files)).rejects.toThrow(/signature/)
    vi.stubEnv(env, undefined)
    await expect(load(files)).resolves.toMatchObject({ manifest: { id: 'demo' } })
    await expect(load(artifact())).rejects.toThrow(/publisher/)
  })
  it('rejects other publishers and invalid pins', async () => {
    const other = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    vi.stubEnv(env, JSON.stringify({ demo: { ...pin, publicKey: other } }))
    await expect(load(artifact())).rejects.toThrow(/signature/)
    vi.stubEnv(env, '{')
    await expect(load(artifact())).rejects.toThrow(/configuration/)
  })
  it('enforces the publisher floor and host API even for authentic packages', async () => {
    await expect(load(artifact('1.1.9'))).rejects.toThrow(/minimum/)
    await expect(load(artifact('2.0.0', '^999.0'))).rejects.toThrow(/Seti/i)
  })
  it('compares numeric releases and rejects replay and same-version replacements', () => {
    const history = [{ version: '1.10.0', hash: 'a' }]
    expect(releaseProblem({ version: '1.9.9', hash: 'b' }, history)).toBeTruthy()
    expect(releaseProblem({ version: '1.10.0', hash: 'b' }, history)).toBeTruthy()
    expect(releaseProblem({ version: '1.10.0', hash: 'a' }, history)).toBeNull()
    expect(releaseProblem({ version: '1.11.0', hash: 'b' }, history)).toBeNull()
  })
})
