import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { afterAll, describe, expect, it } from 'vitest'
import { Proc } from './proc.js'
import { SOCKET_SAMPLE_MS, SocketSampler, socketInodes, type SamplerHost } from './socket-sampler.js'
import type { SocketKey } from './store/socket-days.js'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-socket-sampler-'))

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

const HEAD = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode'
const row = (local: string, remote: string, state: string, inode: number) =>
  `   0: ${local} ${remote} ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${String(inode)} 1`

/** One process of the fixture tree: its fds' links, its network namespace and its socket tables. */
function plantProcess(
  pid: number,
  links: readonly string[],
  tables: Record<string, string> = {},
  namespace = 'net:[4026531840]',
): void {
  const dir = path.join(root, String(pid))
  fs.mkdirSync(path.join(dir, 'fd'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'ns'), { recursive: true })
  fs.mkdirSync(path.join(dir, 'net'), { recursive: true })
  links.forEach((target, fd) => {
    fs.symlinkSync(target, path.join(dir, 'fd', String(fd)))
  })
  fs.symlinkSync(namespace, path.join(dir, 'ns', 'net'))
  fs.writeFileSync(path.join(dir, 'stat'), `${String(pid)} (x) S 1 ${'0 '.repeat(17)}${String(pid * 10)} 0 0`)
  for (const [name, text] of Object.entries(tables)) {
    fs.writeFileSync(path.join(dir, 'net', name), text)
  }
}

const UDP = [HEAD, row('00000000:13C4', '00000000:0000', '07', 501), row('1401A8C0:9C40', '0302010A:13C4', '01', 502)]
const TCP = [HEAD, row('1401A8C0:D433', '08080808:01BB', '01', 601), row('0100007F:D434', '0100007F:0CEA', '01', 602)]
const tables = { tcp: TCP.join('\n'), udp: UDP.join('\n'), tcp6: HEAD, udp6: HEAD }

plantProcess(100, ['socket:[501]', '/dev/null', 'socket:[602]'], tables)
plantProcess(101, ['socket:[502]', 'pipe:[9]'], tables)
plantProcess(200, ['socket:[601]'], tables)
plantProcess(300, ['socket:[701]'], { tcp: HEAD, udp: HEAD, tcp6: HEAD, udp6: HEAD }, 'net:[4026532999]')

const task = (id: string, hostNetwork: boolean): Task => ({ id, sandbox: true, host_network: hostNetwork }) as Task

function host(sandboxOn = true): { host: SamplerHost; added: [string, string, SocketKey[]][]; reads: () => number } {
  const added: [string, string, SocketKey[]][] = []
  let reads = 0
  const known = new Map([
    ['open', task('open', true)],
    ['closed', task('closed', false)],
  ])
  return {
    host: {
      proc: new Proc(root),
      task: async (id) => {
        reads += 1
        return Promise.resolve(known.get(id))
      },
      sandboxOn: async () => Promise.resolve(sandboxOn),
      proxyPort: (id) => (id === 'open' ? 3306 : null),
      ephemeral: () => ({ low: 32768, high: 60999 }),
      add: async (taskId, day, keys) => {
        added.push([taskId, day, [...keys]])
        return Promise.resolve()
      },
    },
    added,
    reads: () => reads,
  }
}

const trees = [
  { taskId: 'open', pids: [100] },
  { taskId: 'open', pids: [101] },
  { taskId: 'closed', pids: [200] },
]

describe('the socket sampler', () => {
  it("reads only socket links from the agent's processes", () => {
    expect([...socketInodes(new Proc(root), [100, 101, 404])].sort((a, b) => a.localeCompare(b))).toEqual([
      '501',
      '502',
      '602',
    ])
  })

  it('samples agents on Host network only, by class and port, leaving out its proxy', async () => {
    const fake = host()
    await new SocketSampler(fake.host).sample(trees, '2026-12-13')
    expect(fake.added).toEqual([
      [
        'open',
        '2026-12-13',
        [
          { proto: 'udp', class: 'bound', port: 5060 },
          { proto: 'udp', class: 'private', port: 5060 },
        ],
      ],
    ])
  })

  it('reads each network namespace its processes are in, whichever process comes first', async () => {
    const fake = host()
    await new SocketSampler(fake.host).sample([{ taskId: 'open', pids: [300, 100, 101] }], '2026-12-13')
    expect(fake.added.at(0)?.[2]).toEqual([
      { proto: 'udp', class: 'bound', port: 5060 },
      { proto: 'udp', class: 'private', port: 5060 },
    ])
  })

  it('leaves out a pid a newer process took over since the walk', async () => {
    const fake = host()
    await new SocketSampler(fake.host).sample([{ taskId: 'open', pids: [100, 101], starts: [7, 1010] }], 'd')
    expect(fake.added.at(0)?.[2]).toEqual([{ proto: 'udp', class: 'private', port: 5060 }])
  })

  it('samples at most every 30 seconds, and nothing while the install has no sandbox', async () => {
    const fake = host()
    const sampler = new SocketSampler(fake.host)
    const start = Date.parse('2026-12-13T10:00:00Z')
    await sampler.note(trees, start)
    await sampler.note(trees, start + 10_000)
    await sampler.note(trees, start + SOCKET_SAMPLE_MS)
    expect(fake.added.map(([taskId]) => taskId)).toEqual(['open', 'open'])
    const off = host(false)
    await new SocketSampler(off.host).note(trees, start)
    expect(off.added).toEqual([])
    expect(off.reads()).toBe(0)
  })
})
