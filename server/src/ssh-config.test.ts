import { checkSshOption, sshHostBody, sshHostFields } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { masterConfig, passwordHosts, renderHosts } from './sandbox-ssh-files.js'
import {
  chainDigest,
  checkJump,
  firstHop,
  hostMap,
  reachKeys,
  sandboxSshConfig,
  sshChain,
  sshReach,
  sshRoute,
} from './ssh-config.js'
import type { SshHostRow } from './store/ssh.js'

const host = (alias: string, hostname: string, port = 22, jump: string | null = null): SshHostRow => ({
  alias,
  hostname,
  port,
  user: 'ops',
  key_id: `key-${alias}`,
  password_id: null,
  jump,
  options: [],
  created_at: 'x',
  updated_at: 'x',
})

const HOSTS = [
  host('bastion', '203.0.113.9', 2222),
  host('k8s', '192.0.2.9', 22, 'bastion'),
  host('metrics', '192.0.2.20', 22, 'k8s'),
  host('db', '198.51.100.7'),
]
const rows = hostMap(HOSTS)

const keyless = (alias: string) => HOSTS.map((entry) => (entry.alias === alias ? { ...entry, key_id: null } : entry))

describe('jump chains', () => {
  it('walks a chain outward and routes through its first hop', () => {
    expect(sshChain(rows, 'metrics').map((entry) => entry.alias)).toEqual(['metrics', 'k8s', 'bastion'])
    expect(sshRoute(rows, 'metrics')).toBe('192.0.2.20:22 via bastion, k8s')
    expect(sshRoute(rows, 'db')).toBe('198.51.100.7:22')
    expect(firstHop(rows, 'metrics')).toBe('203.0.113.9:2222')
  })

  it('refuses a jump host that is missing, the host itself, or one that would loop', () => {
    expect(() => {
      checkJump(rows, 'db', 'nowhere')
    }).toThrow('No ssh host nowhere')
    expect(() => {
      checkJump(rows, 'db', 'db')
    }).toThrow('cannot jump through itself')
    expect(() => {
      checkJump(rows, 'bastion', 'metrics')
    }).toThrow('metrics already connects through bastion')
    expect(() => {
      checkJump(rows, 'db', 'metrics')
    }).not.toThrow()
  })
})

describe('sshReach', () => {
  it('makes a granted host usable with its jump hosts, each with its own key', () => {
    const reach = sshReach(keyless('metrics'), ['k8s', 'metrics', 'db'])
    expect(reach.enabled).toEqual(['k8s', 'metrics', 'db'])
    expect(reach.usable).toEqual(['k8s', 'db'])
    expect(reach.missing.get('metrics')).toEqual(['metrics'])
    expect(reach.missing.get('k8s')).toEqual([])
    expect(reach.hosts.map((entry) => entry.alias)).toEqual(['bastion', 'k8s', 'db'])
    expect(reachKeys(reach.hosts)).toEqual(['key-bastion', 'key-k8s', 'key-db'])
    expect(reach.jumpFor.get('bastion')).toEqual(['k8s'])
    expect(reach.firstHops).toEqual(['203.0.113.9:2222', '198.51.100.7:22'])
    expect(reach.knownHosts).toEqual(new Set(['[203.0.113.9]:2222', '192.0.2.9', '198.51.100.7']))
  })

  it('leaves a host whose jump host has no key unusable, and offers none of its keys', () => {
    const reach = sshReach(keyless('bastion'), ['metrics'])
    expect(reach.usable).toEqual([])
    expect(reach.missing.get('metrics')).toEqual(['bastion'])
    expect(reach.hosts).toEqual([])
    expect(reach.firstHops).toEqual([])
    expect(reach.knownHosts).toEqual(new Set())
  })

  it('gives nothing without a grant, and offers a key shared by hosts once', () => {
    expect(sshReach(HOSTS, []).hosts).toEqual([])
    const shared = HOSTS.map((entry) => ({ ...entry, key_id: 'one' }))
    expect(reachKeys(sshReach(shared, ['metrics', 'db']).hosts)).toEqual(['one'])
  })
})

describe('sandboxSshConfig', () => {
  it("pins each host's user and key, sends first hops through the proxy and pins host keys", () => {
    const list = HOSTS.map((entry) =>
      entry.alias === 'k8s'
        ? { ...entry, user: 'ubuntu', options: [{ name: 'ServerAliveInterval', value: '30' }] }
        : { ...entry, key_id: entry.alias === 'bastion' ? 'shared' : entry.key_id },
    )
    const reach = sshReach(list, ['k8s'])
    const config = sandboxSshConfig(renderHosts(reach.hosts, '/home/me/.ssh', '/run/seti-ssh-mux'), {
      proxy: { socat: '/usr/bin/socat', port: 3128 },
      knownHosts: '/home/me/.ssh/known_hosts',
    })
    expect(config).toBe(
      [
        'Host bastion',
        '  HostName 203.0.113.9',
        '  Port 2222',
        '  User ops',
        '  IdentityFile /home/me/.ssh/seti-shared.pub',
        '  IdentitiesOnly yes',
        '',
        'Host k8s',
        '  HostName 192.0.2.9',
        '  Port 22',
        '  User ubuntu',
        '  IdentityFile /home/me/.ssh/seti-key-k8s.pub',
        '  IdentitiesOnly yes',
        '  ProxyJump bastion',
        '  ServerAliveInterval 30',
        '',
        'Host *',
        '  ProxyCommand /usr/bin/socat - PROXY:127.0.0.1:%h:%p,proxyport=3128',
        '  UserKnownHostsFile /home/me/.ssh/known_hosts',
        '  GlobalKnownHostsFile /dev/null',
        '  StrictHostKeyChecking yes',
        '  UpdateHostKeys no',
        '  BatchMode yes',
        '  IdentitiesOnly yes',
        '  ForwardAgent no',
        '  ControlMaster no',
        '  ConnectTimeout 10',
        '  ServerAliveInterval 15',
        '  ServerAliveCountMax 3',
        '',
      ].join('\n'),
    )
    expect(config).not.toContain('metrics')
    expect(config).not.toContain('db')
  })
})

const LOGIN = { user: 'ops', key_id: 'k1' }

describe('extra ssh options', () => {
  it('keeps the allowed ones, spelled as ssh does', () => {
    expect(checkSshOption('serveraliveinterval', ' 30 ')).toEqual({
      ok: true,
      option: { name: 'ServerAliveInterval', value: '30' },
    })
    expect(checkSshOption('PubkeyAcceptedAlgorithms', '+ssh-rsa')).toMatchObject({ ok: true })
    expect(checkSshOption('Compression', 'maybe')).toEqual({ ok: false, problem: 'Compression maybe is not valid' })
  })

  it.each([
    ['ProxyCommand', 'nc %h %p', 'runs commands on this machine'],
    ['LocalCommand', 'touch ~/x', 'runs commands'],
    ['PermitLocalCommand', 'yes', 'runs commands'],
    ['Match', 'exec true', 'runs commands'],
    ['Include', '~/.ssh/other', 'reads other files'],
    ['IdentityAgent', '~/agent', 'is managed by Seti'],
    ['IdentityFile', '~/.ssh/id_ed25519', 'has its own field: Key'],
    ['CertificateFile', '~/.ssh/cert', 'is managed by Seti'],
    ['ControlPath', '~/cm', 'forwards sockets'],
    ['LocalForward', '5432 db:5432', 'forwards sockets'],
    ['StrictHostKeyChecking', 'no', 'is managed by Seti'],
    ['User', 'root', 'has its own field: User'],
    ['ProxyJump', 'evil', 'has its own field'],
    ['KnownHostsCommand', '/bin/true', 'runs commands'],
    ['SetEnv', 'FOO=bar', 'passes environment'],
    ['VisualHostKey', 'yes', 'VisualHostKey is not supported'],
  ])('refuses %s', (name, value, problem) => {
    const result = checkSshOption(name, value)
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.problem).toContain(problem)
  })

  it('refuses values with spaces, tokens or quotes, and an option set twice', () => {
    expect(checkSshOption('Ciphers', 'aes128-ctr %h').ok).toBe(false)
    expect(checkSshOption('ConnectTimeout', '"5"').ok).toBe(false)
    const twice = sshHostFields.safeParse({
      ...LOGIN,
      hostname: 'a.example',
      options: [
        { name: 'ConnectTimeout', value: '5' },
        { name: 'connecttimeout', value: '6' },
      ],
    })
    expect(twice.error?.issues[0]?.message).toBe('ConnectTimeout is set twice')
    const parsed = sshHostFields.parse({
      ...LOGIN,
      hostname: 'a.example',
      options: [{ name: 'tcpkeepalive', value: 'yes' }],
    })
    expect(parsed).toEqual({
      hostname: 'a.example',
      port: 22,
      user: 'ops',
      auth: 'key',
      key_id: 'k1',
      jump: null,
      options: [{ name: 'TCPKeepAlive', value: 'yes' }],
    })
  })

  it('refuses host names with users, ports or shell characters, and a host without a user or key', () => {
    expect(sshHostFields.safeParse({ ...LOGIN, hostname: 'root@a.example' }).success).toBe(false)
    expect(sshHostFields.safeParse({ ...LOGIN, hostname: 'a.example:22' }).success).toBe(false)
    expect(sshHostFields.safeParse({ ...LOGIN, hostname: '$(id)' }).success).toBe(false)
    expect(sshHostFields.safeParse({ ...LOGIN, hostname: 'a.example', port: 70_000 }).success).toBe(false)
    expect(sshHostFields.safeParse({ ...LOGIN, hostname: 'a.example', user: 'a b' }).success).toBe(false)
    expect(sshHostBody.safeParse({ hostname: 'a.example', user: 'ops' }).error?.issues[0]?.path).toEqual(['key_id'])
  })

  it('takes a password host without a key, keeps the password as typed and refuses a line break', () => {
    const parsed = sshHostBody.parse({ hostname: 'a.example', user: 'ops', auth: 'password', password: ' p w ' })
    expect(parsed).toMatchObject({ auth: 'password', key_id: null, password: ' p w ' })
    expect(sshHostBody.parse({ hostname: 'a.example', user: 'ops', auth: 'password' }).password).toBeUndefined()
    const broken = sshHostBody.safeParse({ hostname: 'a.example', user: 'ops', auth: 'password', password: 'a\nb' })
    expect(broken.error?.issues[0]?.message).toBe('A password cannot hold a line break')
    expect(JSON.stringify(broken.error)).not.toContain('a\nb')
    const long = (password: string) => sshHostBody.safeParse({ hostname: 'a', user: 'ops', auth: 'password', password })
    expect(long('p'.repeat(1023)).success).toBe(true)
    expect(long('p'.repeat(1024)).error?.issues[0]?.message).toBe('Passwords are at most 1023 bytes')
    expect(long('\u00e9'.repeat(512)).success).toBe(false)
    const keyed = sshHostBody.safeParse({ ...LOGIN, hostname: 'a.example', password: 'x' })
    expect(keyed.error?.issues[0]?.path).toEqual(['password'])
  })
})

describe('password hosts', () => {
  const list = HOSTS.map((entry) =>
    entry.alias === 'k8s' || entry.alias === 'bastion'
      ? { ...entry, key_id: null, password_id: `pw-${entry.alias}` }
      : entry,
  )

  it('log in through their master socket, never a key, and their masters start jump hosts first', () => {
    const reach = sshReach(list, ['k8s'])
    expect(reach.usable).toEqual(['k8s'])
    const config = sandboxSshConfig(renderHosts(reach.hosts, '/home/me/.ssh', '/run/seti-ssh-mux'), {
      proxy: { socat: '/usr/bin/socat', port: 3128 },
      knownHosts: '/home/me/.ssh/known_hosts',
    })
    const block = config.split('\n\n').find((entry) => entry.startsWith('Host k8s')) ?? ''
    expect(block).toMatch(/^ {2}ControlPath \/run\/seti-ssh-mux\/[0-9a-f]{16}\/s$/m)
    expect(block).toContain('  PubkeyAuthentication no')
    expect(block).not.toContain('IdentityFile')
    expect(config).toContain('  BatchMode yes')
    expect(passwordHosts([...reach.hosts].toReversed())).toEqual(['bastion', 'k8s'])
    const forMasters = masterConfig(reach.hosts, null)
    expect(forMasters).toContain('UserKnownHostsFile /run/seti-ssh-files/known_hosts')
    expect(forMasters).not.toContain('pw-')
  })

  it('trust a chain digest that follows the hops and their pins, and nothing else', () => {
    const pins = '[203.0.113.9]:2222 ssh-ed25519 AAAA\n192.0.2.9 ssh-ed25519 BBBB\n198.51.100.1 ssh-ed25519 CCCC\n'
    const digest = chainDigest(list, 'k8s', pins)
    expect(chainDigest(list.toReversed(), 'k8s', pins.split('\n').toReversed().join('\n'))).toBe(digest)
    expect(chainDigest(list, 'k8s', pins.replace('198.51.100.1 ssh-ed25519 CCCC', ''))).toBe(digest)
    expect(chainDigest(list, 'k8s', pins.replace('AAAA', 'DDDD'))).not.toBe(digest)
    const moved = list.map((entry) => (entry.alias === 'bastion' ? { ...entry, port: 2200 } : entry))
    expect(chainDigest(moved, 'k8s', pins)).not.toBe(digest)
  })

  it('count as a login for reach, and a host with neither key nor password does not', () => {
    const bare = list.map((entry) => (entry.alias === 'bastion' ? { ...entry, password_id: null } : entry))
    expect(sshReach(bare, ['k8s']).usable).toEqual([])
    expect(sshReach(bare, ['k8s']).missing.get('k8s')).toEqual(['bastion'])
  })
})
