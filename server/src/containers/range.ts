import { execFile, spawn, type ChildProcess } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { promisify } from 'node:util'
import { findBinary } from '../binaries.js'
import { SUBID_COUNT, type EngineHost } from './prereqs.js'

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
export async function mapRange(child: ChildProcess, host: EngineHost): Promise<void> {
  for (const pipe of [child.stdio[3], child.stdio[4]]) {
    pipe?.on('error', ignorePipeError)
  }
  const pid = String(await childPid(child))
  const { uid, gid } = os.userInfo()
  const map = (own: number, start: number) => ['0', String(own), '1', '1', String(start), String(SUBID_COUNT)]
  await run(host.newuidmap, [pid, ...map(uid, host.uids.start)])
  await run(host.newgidmap, [pid, ...map(gid, host.gids.start)])
  const block = child.stdio[3]
  if (block instanceof Writable) {
    block.write('go')
  }
}

/**
 * Removes folders an engine filled, as root of a namespace with the user's subordinate range: its
 * files belong to ids the user does not own, which the user alone cannot remove.
 */
export async function removeInRange(host: EngineHost, dirs: readonly string[]): Promise<void> {
  if (dirs.length === 0) {
    return
  }
  const parents = [...new Set(dirs.map((dir) => path.dirname(dir)))]
  const binds = parents.flatMap((dir) => ['--bind', dir, dir])
  const args = [
    ...BLOCKED_USERNS,
    '--cap-add',
    'CAP_DAC_OVERRIDE',
    '--cap-add',
    'CAP_FOWNER',
    '--unshare-net',
    '--unshare-pid',
    '--die-with-parent',
    '--ro-bind',
    '/',
    '/',
    ...binds,
    '--',
    findBinary('rm'),
    '-rf',
    '--one-file-system',
    '--',
    ...dirs,
  ]
  const child = spawn(findBinary('bwrap'), args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] })
  let errors = ''
  child.stderr?.on('data', (chunk: Buffer) => (errors += chunk.toString()))
  const done = new Promise<number | null>((resolve) => child.once('exit', resolve))
  await mapRange(child, host)
  if ((await done) !== 0) {
    throw new Error(`Could not remove the container engine's files: ${errors.trim().slice(0, 300)}`)
  }
}
