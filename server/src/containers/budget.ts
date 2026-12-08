import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { WARNING_FREE_SHARE } from '../disk-trend.js'

const run = promisify(execFile)
const CHECK_MS = 60_000

/** Images, containers, volumes and build cache one agent's engine may keep: a full e2e stack is
 * 1 to 2 GB, so 20 GB leaves room for several without letting one agent fill a shared disk. */
const STORAGE_CAP_BYTES = 20 * 1024 ** 3

const UNITS: Readonly<Record<string, number>> = { B: 1, kB: 1e3, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }

/** The bytes in `docker system df` sizes such as `1.2GB`, one per line. */
export function dfBytes(text: string): number {
  let total = 0
  for (const line of text.split('\n')) {
    const found = /^([\d.]+)\s*([kKMGT]?B)/.exec(line.trim())
    if (found?.[1] !== undefined && found[2] !== undefined) {
      total += Number(found[1]) * (UNITS[found[2]] ?? 1)
    }
  }
  return total
}

interface Watched {
  dir: string
  socket: string
  log: string
}

async function docker(watched: Watched, args: string[]): Promise<string> {
  const config = path.join(path.dirname(watched.socket), 'cli')
  fs.mkdirSync(config, { recursive: true, mode: 0o700 })
  const env = { PATH: process.env.PATH ?? '', DOCKER_HOST: `unix://${watched.socket}`, DOCKER_CONFIG: config }
  const { stdout } = await run('docker', args, { env, timeout: 60_000 })
  return stdout
}

const stored = async (watched: Watched) => dfBytes(await docker(watched, ['system', 'df', '--format', '{{.Size}}']))

/** Why the engine must stop now, after pruning what it can, or null while it fits. */
async function overBudget(watched: Watched): Promise<string | null> {
  const stats = await fs.promises.statfs(watched.dir)
  if (stats.bavail < stats.blocks * WARNING_FREE_SHARE) {
    return `the disk that holds its storage fell under ${String(100 * WARNING_FREE_SHARE)} percent free`
  }
  if ((await stored(watched)) <= STORAGE_CAP_BYTES) {
    return null
  }
  await docker(watched, ['image', 'prune', '-af'])
  await docker(watched, ['builder', 'prune', '-af'])
  fs.appendFileSync(watched.log, 'Seti pruned unused images and build cache: storage was over its 20 GB cap\n')
  return (await stored(watched)) > STORAGE_CAP_BYTES ? 'its containers and volumes hold over 20 GB' : null
}

/** Checks the engine's disk and storage every minute until stopped; calls `stop` with the reason. */
export function watchBudget(watched: Watched, stop: (why: string) => void): () => void {
  const timer = setInterval(() => {
    overBudget(watched)
      .then((why) => {
        if (why !== null) {
          stop(why)
        }
      })
      .catch(() => undefined)
  }, CHECK_MS)
  timer.unref()
  return () => {
    clearInterval(timer)
  }
}
