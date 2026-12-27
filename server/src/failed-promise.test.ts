import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/** Runs a script in its own process with no PostgreSQL to reach, and says how it ended. */
function outcome(script: string): { status: number | null; out: string; err: string } {
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: path.dirname(import.meta.dirname),
    env: { ...process.env, SETI_DATABASE_URL: 'postgresql:///none?host=/nonexistent' },
    encoding: 'utf8',
    timeout: 60_000,
  })
  return { status: run.status, out: run.stdout, err: run.stderr }
}

/** Gives a rejection nobody handles the time to end the process, then ends it well. */
const SURVIVE = `
  await new Promise((resolve) => setTimeout(resolve, 200))
  process.stdout.write('alive')
  process.exit(0)
`

const RELAY = `
  import http from 'node:http'
  import { PassThrough } from 'node:stream'
  import { relayUpgrade } from './src/egress-relay.js'
  let sending
  const upstream = http.createServer((req, res) => {
    sending = res
    res.writeHead(403, { 'content-length': 100 })
    res.write('half')
  })
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve))
  const out = http.request({ host: '127.0.0.1', port: upstream.address().port, agent: false })
  const socket = new PassThrough()
  socket.on('error', (e) => process.stdout.write('socket error: ' + e.message))
  relayUpgrade('ws.example.com', socket, Buffer.alloc(0), out)
  await new Promise((resolve) => out.once('response', resolve))
`

describe('a failed promise leaves the server running', () => {
  it('when a client closes its connection while the upstream still answers its handshake', () => {
    const { status, out, err } = outcome(`${RELAY} socket.destroy() ${SURVIVE}`)
    expect({ status, out, err }).toEqual({ status: 0, out: 'alive', err: '' })
  })

  it('when the upstream drops the connection within its answer, which the client gets as a 502', () => {
    const { status, out, err } = outcome(`${RELAY}
      socket.on('data', (data) => process.stdout.write(data))
      sending.destroy()
      ${SURVIVE}`)
    expect({ status, err }).toEqual({ status: 0, err: '' })
    expect(out.match(/HTTP\/1\.1 502 Bad Gateway/g)).toHaveLength(1)
    expect(out).toContain('could not reach ws.example.com')
    expect(out).toMatch(/alive$/)
  })

  it("when the database fails a read of an agent's shells, which the caller hears of", () => {
    const { status, out } = outcome(`
      import { shellIndex } from './src/background-shells.js'
      await shellIndex('task').catch((e) => process.stdout.write('caller: ' + e.code + ' '))
      ${SURVIVE}`)
    expect({ status, out }).toEqual({ status: 0, out: 'caller: ENOENT alive' })
  })

  it("when a read of an agent's history fails, which the caller hears of", () => {
    const { status, out } = outcome(`
      import { agentEvidence } from './src/reach-evidence-scan.js'
      const places = { home: '/home/u', seti: [], hidden: [], own: [], readOnly: [] }
      const failing = async () => { throw new Error('no rows') }
      await agentEvidence('task', places, '2026-12-01', failing)
        .catch((e) => process.stdout.write('caller: ' + e.message + ' '))
      ${SURVIVE}`)
    expect({ status, out }).toEqual({ status: 0, out: 'caller: no rows alive' })
  })

  it('when the database fails to forget a removed folder, which is logged once', () => {
    const { status, out, err } = outcome(`
      import { forgetSizes } from './src/size-cache.js'
      forgetSizes('/srv/removed')
      ${SURVIVE}`)
    expect({ status, out }).toEqual({ status: 0, out: 'alive' })
    expect(err.match(/storage: saved sizes could not be changed: .*ENOENT/g)).toHaveLength(1)
  })
})
