import { countableHost } from '@seti/shared'
import type { Finding } from './reach-evidence-paths.js'

/** Programs whose traffic is not HTTP: SIP, raw TCP or UDP, DNS, ICMP and the like. */
const NOT_HTTP = new Set([
  'nc',
  'ncat',
  'netcat',
  'telnet',
  'socat',
  'sipp',
  'sipsak',
  'sngrep',
  'dig',
  'nslookup',
  'host',
  'ping',
  'ping6',
  'traceroute',
  'mtr',
  'nmap',
  'ftp',
  'tftp',
  'smbclient',
  'ldapsearch',
  'mosquitto_pub',
  'mosquitto_sub',
  'snmpget',
  'snmpwalk',
  'iperf3',
])

/** Database clients, their default port and port option; a client given no host uses this machine. */
const DATABASES: Readonly<Record<string, { port: number; option: string }>> = {
  psql: { port: 5432, option: '-p' },
  pg_dump: { port: 5432, option: '-p' },
  pg_restore: { port: 5432, option: '-p' },
  mysql: { port: 3306, option: '-P' },
  mariadb: { port: 3306, option: '-P' },
  mysqldump: { port: 3306, option: '-P' },
  'redis-cli': { port: 6379, option: '-p' },
  mongosh: { port: 27017, option: '--port' },
  mongo: { port: 27017, option: '--port' },
  'clickhouse-client': { port: 9000, option: '--port' },
  cqlsh: { port: 9042, option: '--port' },
}

/** Servers that listen on a TCP port, with the port they take when given none. */
const SERVERS: Readonly<Record<string, number>> = {
  vite: 5173,
  next: 3000,
  uvicorn: 8000,
  gunicorn: 8000,
  flask: 5000,
  rails: 3000,
  serve: 3000,
  'http-server': 8080,
  'webpack-dev-server': 8080,
  hugo: 1313,
  jekyll: 4000,
}

const SSH_PROGRAMS = new Set(['ssh', 'scp', 'sftp', 'rsync', 'sshfs', 'mosh'])
/** Options of ssh that take a value, so the word after them is not the host. */
const SSH_VALUED = new Set([
  '-b',
  '-c',
  '-D',
  '-E',
  '-e',
  '-F',
  '-I',
  '-i',
  '-J',
  '-L',
  '-l',
  '-m',
  '-O',
  '-o',
  '-p',
  '-Q',
  '-R',
  '-S',
  '-W',
  '-w',
])

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0'])
const URL = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#\s]*@)?(\[[0-9a-f:.]+\]|[^/:?#\s]+)(?::(\d{1,5}))?/i
const REMOTE_PATH = /^(?:[^@/\s]+@)?([A-Za-z0-9][A-Za-z0-9.-]{0,252}):(?!\/\/)/
const SSH_URL = /^ssh:\/\/(?:[^@/\s]+@)?([A-Za-z0-9][A-Za-z0-9.-]{0,252})/
const GIT_SSH = /^(?:[^@/\s]+@)([A-Za-z0-9][A-Za-z0-9.-]{0,252}):/
const SSH_ALIAS = /^[A-Za-z0-9][A-Za-z0-9._-]{0,252}$/

const finding = (kind: Finding['kind'], name: string): Finding => ({ kind, name, write: false })

const isLocal = (host: string) => LOCAL_HOSTS.has(host) || host.startsWith('127.')

/** The value of a short or long option: `-p 80`, `-p80`, `--port 80` or `--port=80`. */
function optionValue(args: readonly string[], short: string, long: string): string | null {
  for (const [index, arg] of args.entries()) {
    if (arg === short || arg === long) {
      return args[index + 1] ?? null
    }
    if (arg.startsWith(`${long}=`)) {
      return arg.slice(long.length + 1)
    }
    if (short.length === 2 && arg.startsWith(short) && arg.length > 2 && !arg.startsWith('--')) {
      return arg.slice(2)
    }
  }
  return null
}

const portOf = (text: string | null): number | null => {
  const port = Number(/(\d{1,5})$/.exec(text ?? '')?.[1] ?? Number.NaN)
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null
}

/** A web address a call names: this machine's service, or a host and port for the allowlist. */
export function urlFinding(text: string): Finding | null {
  const match = URL.exec(text)
  const scheme = text.slice(0, text.indexOf(':')).toLowerCase()
  if (match === null || (scheme !== 'http' && scheme !== 'https')) {
    return null
  }
  const host = (match[1] ?? '').toLowerCase()
  const port = portOf(match[2] ?? null) ?? (scheme === 'https' ? 443 : 80)
  if (isLocal(host)) {
    return finding('service', String(port))
  }
  const bare = host.replace(/^\[|\]$/g, '')
  return countableHost(bare) ? finding('host', `${bare}:${String(port)}`) : null
}

/** The first word that is neither an option nor an option's value: ssh's host. */
function sshTarget(args: readonly string[]): string | null {
  for (let at = 0; at < args.length; at += 1) {
    const arg = args[at] ?? ''
    if (SSH_VALUED.has(arg)) {
      at += 1
    } else if (!arg.startsWith('-')) {
      return arg
    }
  }
  return null
}

const sshHost = (word: string): string | null => {
  const host = (SSH_URL.exec(word)?.[1] ?? word.replace(/^[^@]*@/, '')).toLowerCase()
  return SSH_ALIAS.test(host) ? host : null
}

function sshFindings(program: string, args: readonly string[]): Finding[] {
  if (program === 'ssh' || program === 'mosh') {
    const target = sshTarget(args)
    const host = target === null ? null : sshHost(target)
    return host === null ? [] : [finding('ssh', host)]
  }
  return args.flatMap((arg) => {
    const host = SSH_URL.exec(arg)?.[1] ?? REMOTE_PATH.exec(arg)?.[1]
    return host === undefined ? [] : [finding('ssh', host.toLowerCase())]
  })
}

/** Git over SSH by a remote it names: GitHub's goes through the credential's token as https. */
function gitFindings(args: readonly string[]): Finding[] {
  return args.flatMap((arg) => {
    const host = (GIT_SSH.exec(arg)?.[1] ?? SSH_URL.exec(arg)?.[1])?.toLowerCase()
    if (host === undefined) {
      return []
    }
    return host === 'github.com' ? [finding('login', 'git_ssh')] : [finding('ssh', host)]
  })
}

function databaseFindings(
  program: string,
  args: readonly string[],
  client: { port: number; option: string },
): Finding[] {
  const url = args.map((arg) => URL.exec(arg)).find((match) => match !== null)
  const host = optionValue(args, '-h', '--host') ?? url?.[1] ?? null
  const given = portOf(optionValue(args, client.option, '--port')) ?? portOf(url?.[2] ?? null) ?? client.port
  if (host !== null && !isLocal(host.toLowerCase()) && !host.startsWith('/')) {
    return [finding('network', program)]
  }
  return [finding('service', String(given))]
}

function listenFindings(program: string, args: readonly string[]): Finding[] {
  if (/^python[\d.]*$/.test(program) && args.includes('http.server')) {
    const after = args[args.indexOf('http.server') + 1]
    return [finding('listen', String(portOf(after ?? null) ?? 8000))]
  }
  if (program === 'php' && args.includes('-S')) {
    return [finding('listen', String(portOf(args[args.indexOf('-S') + 1] ?? null) ?? 80))]
  }
  const fallback = SERVERS[program]
  if (fallback === undefined) {
    return []
  }
  return [finding('listen', String(portOf(optionValue(args, '-p', '--port')) ?? fallback))]
}

/** A netcat that listens, on the port its -p or last word names; 0 where it names none. */
function ncListens(program: string, args: readonly string[]): Finding | null {
  if ((program !== 'nc' && program !== 'ncat') || !args.some((arg) => /^-[a-z]*l/.test(arg))) {
    return null
  }
  const port = portOf(optionValue(args, '-p', '--port')) ?? portOf(args.at(-1) ?? null) ?? 0
  return finding('listen', String(port))
}

/** What a program's network use changes in the sandbox: SSH, services, other protocols, hosts. */
export function networkFindings(program: string, args: readonly string[]): Finding[] {
  const urls = args.flatMap((arg) => urlFinding(arg) ?? [])
  if (SSH_PROGRAMS.has(program)) {
    return [...sshFindings(program, args), ...urls]
  }
  if (program === 'git') {
    return [...gitFindings(args), ...urls]
  }
  const client = DATABASES[program]
  if (client !== undefined) {
    return databaseFindings(program, args, client)
  }
  if (NOT_HTTP.has(program)) {
    return [ncListens(program, args) ?? finding('network', program)]
  }
  return [...listenFindings(program, args), ...urls]
}
