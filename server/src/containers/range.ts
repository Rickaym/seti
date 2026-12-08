import { execFile, spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { promisify } from 'node:util'
import { findBinary } from '../binaries.js'
import { SUBID_COUNT, type EngineHost } from './prereqs.js'
import type { Slice } from './slices.js'

const run = promisify(execFile)
const INFO_MS = 10_000

/** The pipes close with a reset when bwrap and its children exit; nothing waits on them then. */
const ignorePipeError = () => undefined

/** bwrap arguments that make a user namespace wait for its map: fd 3 blocks it, fd 4 reports it. */
export const BLOCKED_USERNS = ['--unshare-user', '--uid', '0', '--gid', '0', '--userns-block-fd', '3', '--info-fd', '4']

/** The pid bwrap reports on its info pipe for the namespace's first process. */
async function childPid(child: ChildProcess): Promise<number> {
  const info = child.stdio[4]
  if (info === null || info === undefined) {
    throw new Error('bwrap has no info pipe')
  }
  return new Promise((resolve, reject) => {
    let text = ''
    const timer = setTimeout(() => {
      reject(new Error('bwrap did not report its namespace'))
    }, INFO_MS)
    info.on('data', (chunk: Buffer) => {
      text += chunk.toString()
      const found = /"child-pid":\s*(\d+)/.exec(text)
      if (found?.[1] !== undefined) {
        clearTimeout(timer)
        resolve(Number(found[1]))
      }
    })
    child.once('exit', () => {
      clearTimeout(timer)
      reject(new Error('bwrap exited before its namespace was ready'))
    })
  })
}

/**
 * Maps the namespace bwrap made to the user's own id as root and the user's subordinate range
 * after it, through the setuid helpers as rootless engines do, then lets it go on.
 */
export async function mapRange(child: ChildProcess, host: EngineHost, slice: Slice): Promise<void> {
  for (const pipe of [child.stdio[3], child.stdio[4]]) {
    pipe?.on('error', ignorePipeError)
  }
  const pid = String(await childPid(child))
  const { uid, gid } = os.userInfo()
  const map = (own: number, start: number) => ['0', String(own), '1', '1', String(start), String(SUBID_COUNT)]
  await run(host.newuidmap, [pid, ...map(uid, slice.uid)])
  await run(host.newgidmap, [pid, ...map(gid, slice.gid)])
  const block = child.stdio[3]
  if (block instanceof Writable) {
    block.write('go')
  }
}

/** Runs a fixed program as root of the agent's slice, with the given capabilities and folders. */
async function inSlice(range: { host: EngineHost; slice: Slice }, caps: string[], binds: string[], argv: string[]) {
  const args = [
    ...BLOCKED_USERNS,
    ...caps.flatMap((cap) => ['--cap-add', cap]),
    ...['--unshare-net', '--unshare-pid', '--die-with-parent', '--ro-bind', '/', '/', '--dev', '/dev'],
    ...binds.flatMap((dir) => ['--bind', dir, dir]),
    '--',
    ...argv,
  ]
  const child = spawn(findBinary('bwrap'), args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] })
  let errors = ''
  child.stderr?.on('data', (chunk: Buffer) => (errors += chunk.toString()))
  const done = new Promise<number | null>((resolve) => child.once('exit', resolve))
  await mapRange(child, range.host, range.slice)
  return { code: await done, errors: errors.trim().slice(0, 300) }
}

/**
 * Removes folders an engine filled, as root of the agent's slice: its files belong to ids the
 * user does not own, which the user alone cannot remove.
 */
export async function removeInRange(range: { host: EngineHost; slice: Slice }, dirs: readonly string[]): Promise<void> {
  if (dirs.length === 0) {
    return
  }
  const parents = [...new Set(dirs.map((dir) => path.dirname(dir)))]
  const argv = [findBinary('rm'), '-rf', '--one-file-system', '--', ...dirs]
  const { code, errors } = await inSlice(range, ['CAP_DAC_OVERRIDE', 'CAP_FOWNER'], parents, argv)
  if (code !== 0) {
    throw new Error(`Could not remove the container engine's files: ${errors}`)
  }
}

/**
 * Gives the user back every entry in the folders that a container handed to an id of the agent's
 * slice. A chown of an entry whose owner or group is outside the slice fails and leaves it as is.
 */
export async function repairOwnership(
  range: { host: EngineHost; slice: Slice },
  dirs: readonly string[],
): Promise<void> {
  const present = dirs.filter((dir) => fs.existsSync(dir))
  if (present.length === 0) {
    return
  }
  const script = 'find "$@" -xdev \\( ! -uid 0 -o ! -gid 0 \\) -exec chown -h 0:0 {} + 2>/dev/null; exit 0'
  const argv = ['/bin/sh', '-c', script, 'seti-repair', ...present]
  await inSlice(range, ['CAP_CHOWN', 'CAP_DAC_READ_SEARCH', 'CAP_FOWNER'], present, argv)
}
