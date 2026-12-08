import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

/**
 * A Docker daemon stand-in on a unix socket: it answers the ping Seti sends to show the Docker
 * switch, and empty lists, so turning the switch off removes nothing.
 */
export function fakeDockerHost(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-e2e-docker-'))
  const socket = path.join(dir, 'docker.sock')
  http
    .createServer((req, res) => {
      const ping = (req.url ?? '').endsWith('/_ping')
      res.writeHead(200, { 'content-type': ping ? 'text/plain' : 'application/json' })
      res.end(ping ? 'OK' : '[]')
    })
    .listen(socket)
    .unref()
  return `unix://${socket}`
}
