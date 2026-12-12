import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { binaryPath } from './binaries.js'

const run = promisify(execFile)

/** The first Landlock ABI with TCP bind rules (Linux 6.7), and the first that scopes sockets. */
const LANDLOCK_NET_ABI = 4
const LANDLOCK_SCOPE_ABI = 6

/** The Python the open sandbox's first step runs, from the system folders every sandbox mounts. */
const landlockPython = (): string | null => binaryPath('python3', '/usr/bin:/bin')

const NO_PYTHON = 'Host network needs python3 in /usr/bin, which applies its Landlock rules'

const PROBE = [
  'import ctypes',
  'libc = ctypes.CDLL(None, use_errno=True)',
  'libc.syscall.restype = ctypes.c_long',
  'print(libc.syscall(444, None, 0, 1))',
].join('\n')

/**
 * The open sandbox's first step, run with `-I -S` and the command as its arguments: a Landlock
 * domain that handles TCP bind with no port allowed, so nothing binds a TCP port while connect,
 * UDP and unix path sockets keep working; from ABI 6 also scoped from the host's abstract
 * sockets. It refuses to go on where the kernel cannot, so Host network is never weaker silently.
 */
const LANDLOCK_STEP = [
  'import ctypes, os, sys',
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
  'os.execvp(sys.argv[1], sys.argv[1:])',
].join('\n')

/** The Python for the step on Host network, null on its own; throws, naming what is missing. */
export function landlockFor(network: 'own' | 'host'): string | null {
  if (network === 'own') {
    return null
  }
  const python = landlockPython()
  if (python === null) {
    throw new Error(NO_PYTHON)
  }
  return python
}

/** The bwrap init that applies the step and runs `program`; its arguments follow. */
export function landlockInit(python: string, program: string): string[] {
  return ['--', python, '-I', '-S', '-c', LANDLOCK_STEP, program]
}

let probed: Promise<string | null> | null = null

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
    const abi = Number(stdout.trim())
    return abi >= LANDLOCK_NET_ABI
      ? null
      : 'Host network needs Landlock network rules, which this kernel lacks (Linux 6.7 or later, Landlock on)'
  } catch {
    return 'Host network could not read the Landlock version of this kernel'
  }
}

/**
 * Why this install cannot offer Host network, or null when it can: the kernel must restrict TCP
 * bind with Landlock. Read once per process; the kernel does not change under a running Seti.
 */
export async function hostNetworkUnavailable(): Promise<string | null> {
  probed ??= probe()
  return probed
}
