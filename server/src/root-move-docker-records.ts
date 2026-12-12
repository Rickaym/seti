import fs from 'node:fs'
import path from 'node:path'
import { isRecord } from '@seti/shared'
import { errorText } from './error-text.js'
import { Lasting, lstat } from './root-move-folders.js'
import { readPinned, requireNoLinkBelow } from './root-move-pinned.js'

/** What a container's or a volume's record says, as the agent's engine wrote it to its storage. */
export interface EngineRecord {
  kind: 'container' | 'volume'
  /** A container's full id, or a volume's name. */
  id: string
  name: string
  /** The record says it runs; it does only while its engine runs. */
  running: boolean
  /** The restart policy that starts it when its engine starts, or null. */
  restarts: string | null
  /** Its compose project and the folder the project was made in; null outside compose. */
  compose: { project: string; dir: string } | null
  /** The host paths it binds, as the engine sees them: a container's bind mounts, a volume's device. */
  sources: string[]
}

const RECORD_MAX_BYTES = 1024 * 1024
const RECORDS_MAX = 500
const CONTAINER_ID = /^[0-9a-f]{64}$/
const VOLUME_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,254}$/

/** What Seti read of an engine's storage, and how many of its entries it may not read. */
export interface EngineRead {
  records: EngineRecord[]
  /** Folders and files of the records Seti may not read, as with ids of the agent's range. */
  unreadable: number
}

/** Whether a read failed because Seti may not read the entry. */
const isDenied = (e: unknown): boolean =>
  e instanceof Error && 'code' in e && (e.code === 'EACCES' || e.code === 'EPERM')

const rec = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Throws unless `dir` is a folder reached with no link from `root` or the older layout's folder. */
function pinnedDir(dir: string, root: string): void {
  try {
    requireNoLinkBelow(dir, root)
  } catch (e) {
    if (isDenied(e)) {
      throw e
    }
    throw new Lasting(`the engine's storage cannot be read: ${errorText(e)}`)
  }
  if (lstat(dir)?.isDirectory() !== true) {
    throw new Lasting(`${dir} is not a folder`)
  }
}

/** One JSON record of the engine, read as a plain file in `dir` without following a link. */
function readJson(file: string, dir: string): Record<string, unknown> | null {
  const stat = lstat(file)
  if (stat === undefined) {
    return null
  }
  if (stat.size > RECORD_MAX_BYTES) {
    throw new Lasting(`${file} is larger than a record of the engine`)
  }
  try {
    return rec(JSON.parse(readPinned(file, dir)))
  } catch (e) {
    if (isDenied(e)) {
      throw e
    }
    throw new Lasting(`${file} cannot be read as a record of the engine: ${errorText(e)}`)
  }
}

async function namesIn(dir: string, root: string, pattern: RegExp): Promise<string[]> {
  if (lstat(dir) === undefined) {
    return []
  }
  pinnedDir(dir, root)
  const names = (await fs.promises.readdir(dir))
    .filter((name) => pattern.test(name))
    .toSorted((a, b) => a.localeCompare(b, 'en'))
  if (names.length > RECORDS_MAX) {
    throw new Lasting(`${dir} holds more than ${String(RECORDS_MAX)} records`)
  }
  return names
}

/**
 * The policy that starts a stopped container when its engine starts, as dockerd decides at its
 * start: `always`, `unless-stopped` unless stopped by hand, and `on-failure` after a failed exit
 * or a run its engine cut off; null for none.
 */
function restartsWith(policy: string, config: Record<string, unknown>, running: boolean): string | null {
  if (config.HasBeenStartedBefore === false) {
    return null
  }
  const code = rec(config.State).ExitCode
  const failed = running || (typeof code === 'number' && code !== 0)
  const manual = config.HasBeenManuallyStopped === true
  const starts = policy === 'always' || (policy === 'unless-stopped' && !manual) || (policy === 'on-failure' && failed)
  return starts ? policy : null
}

function containerOf(dir: string, id: string): EngineRecord | null {
  const config = readJson(path.join(dir, 'config.v2.json'), dir)
  if (config === null) {
    return null
  }
  const host = readJson(path.join(dir, 'hostconfig.json'), dir) ?? {}
  const running = rec(config.State).Running === true
  const labels = rec(rec(config.Config).Labels)
  const project = text(labels['com.docker.compose.project'])
  const composeDir = text(labels['com.docker.compose.project.working_dir'])
  const sources = Object.values(rec(config.MountPoints))
    .map(rec)
    .filter((mount) => mount.Type === 'bind')
    .map((mount) => text(mount.Source))
    .filter((source) => source !== '')
  const name = text(config.Name).replace(/^\//, '')
  return {
    kind: 'container',
    id,
    name: name === '' ? id.slice(0, 12) : name,
    running,
    restarts: restartsWith(text(rec(host.RestartPolicy).Name), config, running),
    compose: project === '' || composeDir === '' ? null : { project, dir: composeDir },
    sources: [...new Set(sources)],
  }
}

/** A local volume that binds a host path, which its options name as its device; else null. */
function volumeOf(dir: string, name: string): EngineRecord | null {
  const opts = readJson(path.join(dir, 'opts.json'), dir)
  const device = text(opts?.MountDevice)
  const binds = text(opts?.MountOpts)
    .split(',')
    .some((option) => option === 'bind' || option === 'rbind')
  if (!binds || device === '') {
    return null
  }
  return { kind: 'volume', id: name, name, running: false, restarts: null, compose: null, sources: [device] }
}

/** Where records are named: a folder of the storage, and whether files beside them are skipped. */
interface RecordFolder {
  dir: string
  root: string
  pattern: RegExp
  skipFiles: boolean
}

/** One named record, read by `read`; null when the name holds none. */
function recordAt(folder: RecordFolder, name: string, read: (dir: string, name: string) => EngineRecord | null) {
  const dir = path.join(folder.dir, name)
  if (folder.skipFiles && lstat(dir)?.isDirectory() !== true) {
    return null
  }
  pinnedDir(dir, folder.root)
  return read(dir, name)
}

/** Each record named in the folder, with how many Seti may not read. */
async function readEach(
  folder: RecordFolder,
  read: (dir: string, name: string) => EngineRecord | null,
): Promise<EngineRead> {
  const names = await namesIn(folder.dir, folder.root, folder.pattern).catch((e: unknown) => {
    if (isDenied(e)) {
      return null
    }
    throw e
  })
  if (names === null) {
    return { records: [], unreadable: 1 }
  }
  const found: EngineRead = { records: [], unreadable: 0 }
  for (const name of names) {
    try {
      const record = recordAt(folder, name, read)
      if (record !== null) {
        found.records.push(record)
      }
    } catch (e) {
      if (!isDenied(e)) {
        throw e
      }
      found.unreadable += 1
    }
  }
  return found
}

/**
 * Every container in an agent's engine storage, and every volume that binds a host path, read
 * from the records on disk without starting the engine: each a plain file of at most 1 MB
 * reached from `root`, or the older layout's folder, with no link. Throws a lasting refusal
 * when a record cannot be read so; counts, never skips, the entries Seti may not read.
 */
export async function engineRecords(data: string, root: string): Promise<EngineRead> {
  try {
    if (lstat(data) === undefined) {
      return { records: [], unreadable: 0 }
    }
    pinnedDir(data, root)
  } catch (e) {
    if (isDenied(e)) {
      return { records: [], unreadable: 1 }
    }
    throw e
  }
  const containers = await readEach(
    { dir: path.join(data, 'containers'), root, pattern: CONTAINER_ID, skipFiles: false },
    containerOf,
  )
  const volumes = await readEach(
    { dir: path.join(data, 'volumes'), root, pattern: VOLUME_NAME, skipFiles: true },
    volumeOf,
  )
  return {
    records: [...containers.records, ...volumes.records],
    unreadable: containers.unreadable + volumes.unreadable,
  }
}
