import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { binaryPath } from './binaries.js'
import { ephemeralClash } from './ephemeral-ports.js'

const run = promisify(execFile)

/** The first Landlock ABI with TCP bind rules (Linux 6.7), and the first that scopes sockets. */
const LANDLOCK_NET_ABI = 4
const LANDLOCK_SCOPE_ABI = 6

/** The Python the open sandbox's first step runs, from the system folders every sandbox mounts. */
const landlockPython = (): string | null => binaryPath('python3', '/usr/bin:/bin')

const NO_PYTHON = 'Host network needs python3 in /usr/bin, which applies its Landlock rules'
const NOT_TCP =
  'Host network needs plain TCP for stream sockets, and this machine makes them MPTCP or another kind by default'

const NOT_TCP_EXIT = JSON.stringify(`seti: ${NOT_TCP}`)

/** The protocol a default IPv4 and IPv6 stream socket gets: 6 is TCP; a family it lacks passes. */
const DEFAULT_PROTOCOL = [
  'def stream_protocol(family):',
  '    import socket',
  '    try:',
  '        s = socket.socket(family, socket.SOCK_STREAM)',
  '    except OSError:',
  '        return 6',
  '    with s:',
  '        return s.getsockopt(socket.SOL_SOCKET, 38)',
  'def default_protocols():',
  '    import socket',
  '    return [stream_protocol(socket.AF_INET), stream_protocol(socket.AF_INET6)]',
]

const PROBE = [
  'import ctypes',
  ...DEFAULT_PROTOCOL,
  'libc = ctypes.CDLL(None, use_errno=True)',
  'libc.syscall.restype = ctypes.c_long',
  'print(libc.syscall(444, None, 0, 1), *default_protocols())',
].join('\n')

/**
 * The open sandbox's first step, run with `-I -S` and the command as its arguments: a Landlock
 * domain that handles TCP bind with no port allowed, so nothing binds a chosen TCP port while
 * connect, UDP and unix path sockets keep working; from ABI 6 also scoped from the host's
 * abstract sockets. It refuses to go on where the kernel cannot, or where stream sockets are not
 * plain TCP by default (which seccomp could not tell), so Host network is never weaker silently.
 */
const LANDLOCK_STEP = [
  'import ctypes, os, sys',
  ...DEFAULT_PROTOCOL,
  'libc = ctypes.CDLL(None, use_errno=True)',
  'libc.syscall.restype = ctypes.c_long',
  'def fail(what):',
  "    sys.exit('seti: Host network cannot start: ' + what + ': ' + os.strerror(ctypes.get_errno()))",
  'abi = libc.syscall(444, None, 0, 1)',
  `if abi < ${String(LANDLOCK_NET_ABI)}:`,
  "    sys.exit('seti: Host network needs Landlock network rules (Linux 6.7 or later)')",
  `fields = [0, 1, 1] if abi >= ${String(LANDLOCK_SCOPE_ABI)} else [0, 1]`,
  'attr = (ctypes.c_uint64 * len(fields))(*fields)',
  'fd = libc.syscall(444, ctypes.byref(attr), ctypes.sizeof(attr), 0)',
  'if fd < 0:',
  "    fail('landlock_create_ruleset')",
  'if libc.prctl(38, 1, 0, 0, 0) != 0:',
  "    fail('no_new_privs')",
  'if libc.syscall(446, fd, 0) != 0:',
  "    fail('landlock_restrict_self')",
  'os.close(fd)',
  'if default_protocols() != [6, 6]:',
  `    sys.exit(${NOT_TCP_EXIT})`,
  'os.execvp(sys.argv[1], sys.argv[1:])',
].join('\n')

/**
 * The Python for the step on Host network, null on its own; throws, naming what is missing or the
 * guarded port the machine's ephemeral range now covers, so such a sandbox never starts.
 */
export function landlockFor(network: 'own' | 'host'): string | null {
  if (network === 'own') {
    return null
  }
  const python = landlockPython()
  if (python === null) {
    throw new Error(NO_PYTHON)
  }
  const clash = ephemeralClash()
  if (clash !== null) {
    throw new Error(clash)
  }
  return python
}

/** The bwrap init that applies the step and runs `program`; its arguments follow. */
export function landlockInit(python: string, program: string): string[] {
  return ['--', python, '-I', '-S', '-c', LANDLOCK_STEP, program]
}

let probed: Promise<string | null> | null = null

/** What the probe printed: the Landlock ABI, then the default IPv4 and IPv6 stream protocols. */
function probeProblem(printed: string): string | null {
  const [abi = -1, inet = 0, inet6 = 0] = printed.trim().split(/\s+/).map(Number)
  if (abi < LANDLOCK_NET_ABI) {
    return 'Host network needs Landlock network rules, which this kernel lacks (Linux 6.7 or later, Landlock on)'
  }
  return inet === 6 && inet6 === 6 ? null : NOT_TCP
}

async function probe(): Promise<string | null> {
  if (process.platform !== 'linux') {
    return 'Host network needs Linux'
  }
  const python = landlockPython()
  if (python === null) {
    return NO_PYTHON
  }
  try {
    const { stdout } = await run(python, ['-I', '-S', '-c', PROBE], { timeout: 10_000 })
    return probeProblem(stdout)
  } catch {
    return 'Host network could not read the Landlock version of this kernel'
  }
}

/**
 * Why this install cannot offer Host network, or null when it can: the kernel must restrict TCP
 * bind with Landlock and give plain TCP for stream sockets (read once per process), and the
 * machine's ephemeral port range must not cover a port Seti, the EA, PostgreSQL or Redis uses,
 * which an agent's listener could otherwise be handed (read each time).
 */
export async function hostNetworkUnavailable(): Promise<string | null> {
  probed ??= probe()
  return (await probed) ?? ephemeralClash()
}
