import {
  embeddedIpv4,
  hostRefusal,
  ipLiteral,
  MACHINE_REFUSAL,
  machineClass,
  machineHostRefusal,
  namesMachine,
} from '@seti/shared'
import { describe, expect, it } from 'vitest'

/* eslint-disable sonarjs/no-hardcoded-ip -- the addresses the classifier is tested with */

describe('machineClass', () => {
  it.each([
    ['0.0.0.0', 'unspecified'],
    ['0.1.2.3', 'unspecified'],
    ['::', 'unspecified'],
    ['0:0:0:0:0:0:0:0', 'unspecified'],
    ['127.0.0.1', 'loopback'],
    ['127.255.255.254', 'loopback'],
    ['::1', 'loopback'],
    ['0:0:0:0:0:0:0:1', 'loopback'],
    ['[::1]', 'loopback'],
    ['::ffff:127.0.0.1', 'loopback'],
    ['::ffff:7f00:1', 'loopback'],
    ['64:ff9b::7f00:1', 'loopback'],
    ['64:ff9b::127.0.0.1', 'loopback'],
    ['169.254.169.254', 'link_local'],
    ['169.254.170.2', 'link_local'],
    ['169.254.170.23', 'link_local'],
    ['::ffff:169.254.169.254', 'link_local'],
    ['::ffff:a9fe:a9fe', 'link_local'],
    ['fe80::1', 'link_local'],
    ['FE80::1', 'link_local'],
    ['febf::1', 'link_local'],
    ['fe80::1%eth0', 'link_local'],
    ['fd00:ec2::254', 'metadata'],
    ['fd00:ec2::23', 'metadata'],
    ['fd20:ce::254', 'metadata'],
    ['100.100.100.200', 'metadata'],
    ['192.0.0.192', 'metadata'],
    ['168.63.129.16', 'metadata'],
    ['::ffff:168.63.129.16', 'metadata'],
    ['224.0.0.1', 'multicast'],
    ['239.255.255.250', 'multicast'],
    ['ff02::1', 'multicast'],
    ['240.0.0.1', 'reserved'],
    ['255.255.255.255', 'reserved'],
    ['::127.0.0.1', 'reserved'],
    ['::a00:1', 'reserved'],
    ['64:ff9b:1::7f00:1', 'loopback'],
    ['64:ff9b:1:ffff::a9fe:a9fe', 'link_local'],
    ['2002:7f00:1::', 'loopback'],
    ['2002:a83f:8110::1', 'metadata'],
    ['2001:0:4136:e378:8000:63bf:80ff:fffe', 'loopback'],
    ['2001:0:4136:e378:8000:63bf:57c0:7eef', 'metadata'],
  ])('puts %s on the list as %s', (address, refused) => {
    expect(machineClass(address)).toBe(refused)
  })

  it.each([
    '10.0.0.1',
    '172.16.0.9',
    '192.168.1.20',
    '100.64.0.1',
    'fd12:3456::1',
    'fc00::1',
    '::ffff:10.0.0.1',
    '140.82.112.3',
    '2606:4700::6810:84e5',
    '64:ff9b::808:808',
    '64:ff9b:1::808:808',
    '2002:808:808::1',
    '2001:0:4136:e378:8000:63bf:f7f7:f7f7',
    '169.253.255.255',
    '223.255.255.255',
    'fec0::1',
  ])('leaves %s off the list', (address) => {
    expect(machineClass(address)).toBeNull()
  })

  it("counts this machine's own interface addresses in any form", () => {
    const own = ['10.240.0.6', 'fd42:42:42::1']
    expect(machineClass('10.240.0.6', own)).toBe('this_machine')
    expect(machineClass('::ffff:10.240.0.6', own)).toBe('this_machine')
    expect(machineClass('64:ff9b::af0:6', own)).toBe('this_machine')
    expect(machineClass('64:ff9b:1::af0:6', own)).toBe('this_machine')
    expect(machineClass('2002:af0:6::', own)).toBe('this_machine')
    expect(machineClass('fd42:42:42:0::1', own)).toBe('this_machine')
    expect(machineClass('10.240.0.7', own)).toBeNull()
  })

  it('reads no name or malformed address as an address', () => {
    for (const text of ['example.com', '1.2.3.256', '1::2::3', ':::', 'g::1', '', '1:2:3:4:5:6:7:8:9']) {
      expect(machineClass(text), text).toBeNull()
    }
  })
})

describe('embeddedIpv4', () => {
  it.each([
    ['10.0.0.1', '10.0.0.1'],
    ['::ffff:172.17.0.5', '172.17.0.5'],
    ['64:ff9b::ac11:5', '172.17.0.5'],
    ['2002:ac11:5::', '172.17.0.5'],
    ['2001:0:4136:e378:8000:63bf:53ee:fffa', '172.17.0.5'],
  ])('reads %s as %s', (address, v4) => {
    expect(embeddedIpv4(address)).toBe(v4)
  })

  it('reads none in other IPv6 addresses', () => {
    expect(embeddedIpv4('2606:4700::1111')).toBeNull()
  })
})

describe('ipLiteral', () => {
  it.each([
    ['127.1', '127.0.0.1'],
    ['0x7f000001', '127.0.0.1'],
    ['0x7f.1', '127.0.0.1'],
    ['0177.0.0.1', '127.0.0.1'],
    ['2130706433', '127.0.0.1'],
    ['0', '0.0.0.0'],
    ['127.0.0.1.', '127.0.0.1'],
    ['[::1]', '::1'],
    ['::ffff:127.0.0.1', '::ffff:127.0.0.1'],
  ])('reads %s as %s', (host, address) => {
    expect(ipLiteral(host)).toBe(address)
  })

  it.each(['example.com', 'localhost', '1.2.3.4.5', 'a.1', '2130706433.example'])('reads %s as a name', (host) => {
    expect(ipLiteral(host)).toBeNull()
  })
})

describe('machineHostRefusal', () => {
  it.each(['localhost', 'LOCALHOST', 'localhost.', 'seti.localhost', '127.1', '2130706433', '169.254.169.254'])(
    'refuses %s by its name alone',
    (host) => {
      expect(machineHostRefusal(host)).toBe(MACHINE_REFUSAL)
    },
  )

  it.each(['example.com', 'notlocalhost', 'localhost.example.com', '10.0.0.1', '8.8.8.8'])('leaves %s', (host) => {
    expect(machineHostRefusal(host)).toBeNull()
  })

  it('reads allowlist entries with their port', () => {
    expect(namesMachine('localhost:3006')).toBe(true)
    expect(namesMachine('127.0.0.1:5432')).toBe(true)
    expect(namesMachine('api.example.com:8443')).toBe(false)
  })

  it('refuses agent requests for this machine in every spelling with its reason', () => {
    for (const host of ['localhost', '127.1', '2130706433', '0x7f.1', '168.63.129.16', '100.100.100.200']) {
      expect(hostRefusal(host), host).toBe(MACHINE_REFUSAL)
    }
    expect(hostRefusal('10.1.2.3')).toBe('Loopback, private and link-local addresses are never requestable')
  })
})
/* eslint-enable sonarjs/no-hardcoded-ip -- only the tests above need it */
