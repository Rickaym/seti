import fs from 'node:fs'
import { bwrapArgs } from './sandbox-bwrap.js'
import { SANDBOX_RUN } from './sandbox-mounts.js'

const SYSTEM = ['/usr', '/bin', '/lib', '/lib64', '/etc'].filter((dir) => fs.existsSync(dir))

/**
 * bwrap arguments for `command` in a sandbox with the namespaces an agent's sandbox has, the
 * system folders read-only and `run` as its /run/seti, where Seti's relay sockets are.
 */
export const sandboxedArgs = (run: string, command: readonly string[]): string[] => [
  ...bwrapArgs(
    [
      ...SYSTEM.map((dir) => ({ kind: 'ro-bind' as const, src: dir, dest: dir })),
      { kind: 'bind', src: run, dest: SANDBOX_RUN },
    ],
    '/',
  ),
  ...command,
]
