import type { SetupCodeCommand } from '@seti/shared'
import { SETI_SOURCE_DIR } from './config.js'
import { installedRelease } from './release-install.js'

const known = new Map<string, SetupCodeCommand>()

/** How to print a setup code on this host: a release install has the seti command, a clone pnpm. */
export function setupCodeCommand(dir: string = SETI_SOURCE_DIR): SetupCodeCommand {
  let command = known.get(dir)
  if (command === undefined) {
    command = installedRelease(dir) === null ? 'pnpm setup-code' : 'seti setup-code'
    known.set(dir, command)
  }
  return command
}
