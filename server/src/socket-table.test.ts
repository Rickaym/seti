import { describe, expect, it } from 'vitest'
import { parseSocketTable, socketKeys } from './socket-table.js'

const HEAD = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode'
const HEAD6 = '  sl  local_address                         remote_address                        st'

const line = (local: string, remote: string, state: string, inode: number) =>
  `   0: ${local} ${remote} ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${String(inode)} 1`

/** 127.0.0.1, 10.1.2.3, 169.254.169.254, 8.8.8.8 and 192.168.1.20 as the kernel prints them here. */
const LOOP = '0100007F'
const PRIVATE = '0302010A'
const METADATA = 'FEA9FEA9'
const PUBLIC = '08080808'
const LAN = '1401A8C0'
const ANY = '00000000'
/** 169.254.170.2, the address AWS gives a container for its role. */
const CONTAINER = '02AAFEA9'

const TCP = [
  HEAD,
  line(`${ANY}:9F6E`, `${ANY}:0000`, '0A', 101),
  line(`${LOOP}:9F6E`, `${LOOP}:D431`, '01', 102),
  line(`${LOOP}:D432`, `${LOOP}:0CEA`, '01', 103),
  line(`${PRIVATE}:D433`, `${PUBLIC}:01BB`, '01', 104),
  line(`${LAN}:D434`, `${METADATA}:0050`, '02', 105),
  line(`${LAN}:D435`, `${PRIVATE}:1538`, '01', 106),
  line(`${LAN}:D436`, `${PUBLIC}:01BB`, '01', 999),
  line(`${LAN}:D437`, `${PUBLIC}:0016`, '06', 0),
].join('\n')

const UDP = [
  HEAD,
  line(`${ANY}:13C4`, `${ANY}:0000`, '07', 201),
  line(`${LAN}:9C40`, `${PRIVATE}:13C4`, '01', 202),
  line(`${ANY}:C350`, `${ANY}:0000`, '07', 203),
  line(`${LAN}:9C41`, `${CONTAINER}:0050`, '01', 204),
].join('\n')

/** ::1, ::ffff:10.1.2.3, fd00:ec2::254 and 2001:db8::1 in the table's word order on this host. */
const UDP6 = [
  HEAD6,
  line('00000000000000000000000001000000:A000', '00000000000000000000000001000000:0035', '01', 301),
  line('00000000000000000000000000000000:A001', '0000000000000000FFFF00000302010A:0035', '01', 302),
  line('00000000000000000000000000000000:A002', 'C20E00FD000000000000000054020000:0050', '01', 303),
  line('00000000000000000000000000000000:A003', 'B80D0120000000000000000001000000:0035', '01', 304),
].join('\n')

const RANGE = { low: 32768, high: 60999 }

const sockets = [...parseSocketTable(TCP, 'tcp'), ...parseSocketTable(UDP, 'udp'), ...parseSocketTable(UDP6, 'udp')]
const all = new Set(sockets.map((socket) => socket.inode).filter((inode) => inode !== '999'))

describe('the kernel socket tables', () => {
  it('reads each socket with its state, ports and the class of its peer, skipping sockets with no inode', () => {
    expect(sockets.map((socket) => socket.inode)).not.toContain('0')
    expect(parseSocketTable(TCP, 'tcp').at(0)).toEqual({
      inode: '101',
      proto: 'tcp',
      listening: true,
      localPort: 0x9f6e,
      remote: null,
    })
    const classes = sockets.map((socket) => [socket.inode, socket.remote?.class ?? null])
    expect(classes).toEqual([
      ['101', null],
      ['102', 'loopback'],
      ['103', 'loopback'],
      ['104', 'public'],
      ['105', 'metadata'],
      ['106', 'private'],
      ['999', 'public'],
      ['201', null],
      ['202', 'private'],
      ['203', null],
      ['204', 'metadata'],
      ['301', 'loopback'],
      ['302', 'private'],
      ['303', 'metadata'],
      ['304', 'public'],
    ])
  })

  it('ignores lines it cannot read', () => {
    expect(parseSocketTable(`${HEAD}\n   0: nonsense here\n\n`, 'tcp')).toEqual([])
  })
})

describe("an open agent's sample", () => {
  it('keeps the protocol, the class and the port of its own sockets, and no address', () => {
    const keys = socketKeys(sockets, { inodes: all, proxyPort: 3306, ephemeral: RANGE })
    expect(keys).toEqual([
      { proto: 'tcp', class: 'public', port: 443 },
      { proto: 'tcp', class: 'metadata', port: 80 },
      { proto: 'tcp', class: 'private', port: 5432 },
      { proto: 'udp', class: 'bound', port: 5060 },
      { proto: 'udp', class: 'private', port: 5060 },
      { proto: 'udp', class: 'metadata', port: 80 },
      { proto: 'udp', class: 'loopback', port: 53 },
      { proto: 'udp', class: 'private', port: 53 },
      { proto: 'udp', class: 'public', port: 53 },
    ])
    for (const key of keys) {
      expect(Object.keys(key).sort((a, b) => a.localeCompare(b))).toEqual(['class', 'port', 'proto'])
    }
  })

  it('counts a UDP port it holds with no peer only outside the ephemeral range', () => {
    const bound = socketKeys(sockets, { inodes: new Set(['201', '203']), proxyPort: null, ephemeral: RANGE })
    expect(bound).toEqual([{ proto: 'udp', class: 'bound', port: 5060 }])
    const unknown = socketKeys(sockets, { inodes: new Set(['203']), proxyPort: null, ephemeral: null })
    expect(unknown).toEqual([{ proto: 'udp', class: 'bound', port: 50_000 }])
  })

  it('leaves out its listeners, the connections they accepted, its proxy and sockets not its own', () => {
    const keys = socketKeys(sockets, { inodes: new Set(['101', '102', '103']), proxyPort: 3306, ephemeral: RANGE })
    expect(keys).toEqual([])
    const unknownProxy = socketKeys(sockets, { inodes: new Set(['103']), proxyPort: null, ephemeral: RANGE })
    expect(unknownProxy).toEqual([{ proto: 'tcp', class: 'loopback', port: 3306 }])
  })
})
