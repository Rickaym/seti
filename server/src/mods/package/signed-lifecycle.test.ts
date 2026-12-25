import { generateKeyPairSync } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { sql } from '../../db.js'
import { encodeFiles, modInstalls, modVersions } from '../../store/mod-packages.js'
import { data, install, listed, manifestOf, refused, writePackage } from '../../test-mod-packages.js'
import { modHost } from '../bundled.js'
import { installedMod, pinProblem } from '../installed.js'
import { modLogicHost } from '../logic-host.js'
import { folderSource } from './read-folder.js'
import { signIntegration } from './sign-integration.js'
import { SIGNATURE_FILE } from './signed.js'

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const env = 'SETI_INTEGRATION_PUBLISHERS'
const key = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
const script = (version: string) => `export default { commands: { release: () => '${version}' } }`
const folders = new Set<string>()
function trust(id: string, minimum = '1.0.0') {
  vi.stubEnv(env, JSON.stringify({ [id]: { minimum, publicKey: key } }))
}
async function publish(id: string, version: string, directory?: string) {
  const folder = writePackage(
    manifestOf(id, { version, main: 'logic.js', categories: ['integrations'], capabilities: [] }),
    directory,
  )
  folders.add(folder)
  const sidecar = path.join(folder, SIGNATURE_FILE)
  fs.rmSync(sidecar, { force: true })
  fs.writeFileSync(path.join(folder, 'logic.js'), script(version))
  vi.stubEnv(env, undefined)
  const { bytes } = await signIntegration(folderSource(folder).read, privateKey)
  fs.writeFileSync(sidecar, bytes)
  trust(id)
  return folder
}

beforeEach(async () => {
  await data('/mod-admin/dev-mode', 'PUT', { on: true })
})
afterEach(async () => {
  vi.unstubAllEnvs()
  modHost.stopAll()
  await data('/mod-admin/dev-mode', 'PUT', { on: false })
  for (const folder of folders) {
    fs.rmSync(folder, { recursive: true, force: true })
  }
  folders.clear()
})

it('only activates a signed release after consent, rechecks the floor and permits explicit safe rollback', async () => {
  const id = 'signedmail'
  const route = `/mod-admin/mods/${id}`
  const folder = await publish(id, '1.0.0')
  const first = await install(folder)
  expect(first).toMatchObject({ running: true, version: '1.0.0' })
  expect((await modLogicHost.target(id))?.script).toBe(script('1.0.0'))
  await publish(id, '1.1.0', folder)
  await data(`${route}/update/check`, 'POST', {})
  const pending = (await listed(id))?.install?.pending
  expect(pending).toMatchObject({ version: '1.1.0', reason: 'consent' })
  expect((await modLogicHost.target(id))?.script).toBe(script('1.0.0'))
  trust(id, '1.2.0')
  const belowFloor = await refused(`${route}/update/apply`, 'POST', { hash: pending?.hash })
  expect(belowFloor.status).toBe(409)
  expect(belowFloor.detail).toMatch(/minimum/)
  trust(id)
  await data(`${route}/update/apply`, 'POST', { hash: pending?.hash })
  expect((await modLogicHost.target(id))?.script).toBe(script('1.1.0'))
  await publish(id, '1.0.0', folder)
  expect((await refused(`${route}/update/check`, 'POST', {})).detail).toMatch(/advance/)
  trust(id, '1.1.0')
  const rollback = { hash: first.install?.hash }
  expect((await refused(`${route}/rollback`, 'POST', rollback)).detail).toMatch(/minimum/)
  trust(id)
  await data(`${route}/rollback`, 'POST', rollback)
  expect((await modLogicHost.target(id))?.script).toBe(script('1.0.0'))
})

it('keeps the approved release when the signature disappears, trust is removed, or source bytes change', async () => {
  const id = 'signedchat'
  const check = `/mod-admin/mods/${id}/update/check`
  const folder = await publish(id, '1.0.0')
  await install(folder)
  await publish(id, '1.1.0', folder)
  fs.writeFileSync(path.join(folder, 'logic.js'), script('9.9.9'))
  expect((await refused(check, 'POST', {})).detail).toMatch(/signature/)
  fs.unlinkSync(path.join(folder, SIGNATURE_FILE))
  expect((await refused(check, 'POST', {})).detail).toMatch(/signature/)
  vi.stubEnv(env, undefined)
  expect((await refused(check, 'POST', {})).detail).toMatch(/unsigned/)
  expect((await listed(id))?.install?.pending).toBeNull()
  expect((await modLogicHost.target(id))?.script).toBe(script('1.0.0'))
})

it('refuses altered metadata before adoption even if the cached manifest claims a bundled ID', async () => {
  const id = 'signedcache'
  const folder = await publish(id, '1.0.0')
  await install(folder)
  const row = (await modInstalls.get(id)) ?? expect.fail('missing installation')
  modHost.drop(id)
  trust(id, '2.0.0')
  expect(await pinProblem(id, row.current_hash)).toMatch(/minimum/)
  expect(await installedMod(row)).toBeNull()
  trust(id)
  await sql`UPDATE mod_version SET manifest = jsonb_set(manifest,'{id}','"weather"'::jsonb) WHERE mod_id = ${id}`
  expect(await pinProblem(id, row.current_hash)).toMatch(/metadata/)
  expect(await installedMod(row)).toBeNull()
  const version = (await modVersions.get(id, row.current_hash)) ?? expect.fail('missing version')
  version.files.delete(SIGNATURE_FILE)
  vi.stubEnv(env, undefined)
  await sql`UPDATE mod_version SET files = ${encodeFiles(version.files)} WHERE mod_id = ${id}`
  expect(await installedMod(row)).toBeNull()
})
