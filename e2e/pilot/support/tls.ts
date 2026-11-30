import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import tls from 'node:tls'
import { CACHE } from './stack.js'

/** The pilot's own test CA and a certificate for localhost, made once under the rig's cache. */
export interface PilotTls {
  caPem: string
  keyPem: string
  certPem: string
  /** The base64 SHA-256 of the certificate's public key, as Chrome's SPKI flag takes it. */
  spki: string
}

const DIR = path.join(CACHE, 'tls')

function openssl(...args: string[]): void {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- openssl from the host's PATH
  execFileSync('openssl', args, { cwd: DIR, stdio: 'pipe' })
}

export function pilotTls(): PilotTls {
  const file = (name: string) => path.join(DIR, name)
  if (!fs.existsSync(file('leaf.pem'))) {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 })
    fs.writeFileSync(file('leaf.ext'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n')
    const subject = ['-subj', '/CN=Seti pilot test CA']
    openssl(
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '825',
      '-keyout',
      'ca.key',
      '-out',
      'ca.pem',
      ...subject,
    )
    openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', '/CN=localhost')
    const sign = ['-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '397', '-extfile', 'leaf.ext']
    openssl('x509', '-req', '-in', 'leaf.csr', '-out', 'leaf.pem', ...sign)
  }
  const certPem = fs.readFileSync(file('leaf.pem'), 'utf8')
  const der = new X509Certificate(certPem).publicKey.export({ type: 'spki', format: 'der' })
  return {
    caPem: file('ca.pem'),
    keyPem: fs.readFileSync(file('leaf.key'), 'utf8'),
    certPem,
    spki: createHash('sha256').update(der).digest('base64'),
  }
}

/** Serves `target` over TLS on a free loopback port; returns the port and a close function. */
export async function tlsFront(target: number, keys: PilotTls): Promise<{ port: number; close: () => void }> {
  const server = tls.createServer({ key: keys.keyPem, cert: keys.certPem }, (socket) => {
    const upstream = net.connect(target, '127.0.0.1')
    socket.pipe(upstream).pipe(socket)
    const end = () => {
      socket.destroy()
      upstream.destroy()
    }
    socket.on('error', end)
    upstream.on('error', end)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') {
    throw new Error('the TLS front has no port')
  }
  return { port: address.port, close: () => server.close() }
}
