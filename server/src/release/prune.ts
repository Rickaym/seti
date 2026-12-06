import { compareVersions, parseVersion } from './version.js'

/** How many unpacked releases an install keeps for `seti rollback`, the running one included. */
export const RELEASES_KEPT = 3

const UNPACK = /^\.unpack\.[A-Za-z0-9]+$/

/**
 * The folders of a releases directory to remove: releases past the newest RELEASES_KEPT, never
 * one in `protect`, and every unpack an installer left behind.
 */
export function releasesToRemove(names: readonly string[], protect: readonly string[]): string[] {
  const releases = names.filter((name) => name.startsWith('seti-') && parseVersion(name.slice(5)) !== null)
  const old = [...releases].sort((a, b) => compareVersions(b.slice(5), a.slice(5))).slice(RELEASES_KEPT)
  return [...names.filter((name) => UNPACK.test(name)), ...old.filter((name) => !protect.includes(name))]
}
