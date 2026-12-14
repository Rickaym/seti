import { generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto'
import type { DevicePaired, PairingCode } from '@seti/shared'
import { SignJWT } from 'jose'
import type { userApi } from './test-api.js'

type Api = Pick<ReturnType<typeof userApi>, 'sendOk' | 'sendRaw'>

export interface PairedDevice {
  id: string
  key: KeyObject
}

/** No credential of its own, so a request carries only what the caller adds. */
const NO_AUTH = {}

/** A phone paired as the user pairs one, with the key it signs its requests with. */
export async function pairedDevice(api: Api): Promise<PairedDevice> {
  const { code } = await api.sendOk<PairingCode>('POST', '/devices/pairing', {})
  const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const public_key = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
  const body = { code, name: 'Pixel', platform: 'android', public_key }
  const paired = await api.sendOk<DevicePaired>('POST', '/devices/pair', body, NO_AUTH)
  return { id: paired.device_id, key: keys.privateKey }
}

/** One request a device sends: its method, its path after `/api`, and a JSON body if any. */
interface DeviceRequest {
  method: string
  path: string
  body?: unknown
}

/** A request signed by a paired device to `localhost`; its proof names the path without a query. */
export async function fromDevice(api: Api, phone: PairedDevice, { method, path, body }: DeviceRequest) {
  const jws = await new SignJWT({
    htm: method,
    htu: `http://localhost/api${path.split('?')[0] ?? path}`,
    jti: randomBytes(16).toString('base64url'),
  })
    .setProtectedHeader({ alg: 'ES256', typ: 'seti-device+jwt', kid: phone.id })
    .setIssuedAt()
    .sign(phone.key)
  return api.sendRaw(method, path, body, { authorization: `SetiDevice ${jws}` })
}
