import { clip, formatBytes, ROOT_SOFT_QUOTA_BYTES } from '@seti/shared'
import { tasks } from './db.js'
import { overQuota, rootMeasure } from './root-size.js'
import type { StoredRoot } from './store/root-sizes.js'
import { staleClones, type StaleList } from './store/stale-clones.js'

/** How many of an agent's stale clones its line names; the rest are counted. */
const CLONES_SHOWN = 5
/** A path longer than this is cut from its start, so one deep folder cannot crowd the line. */
const PATH_MAX = 80
/** The longest the line gets, whatever the folders' names. */
const LINE_MAX = 1200
/** A working agent's root is walked again for this line at most this often. */
const WALK_MS = 60 * 60_000

/** Anything but printable ASCII: control characters, newlines, bidirectional marks, other scripts. */
const UNPRINTABLE = /[^\x20-\x7E]/gu

/**
 * A folder name an agent or an archive chose, as quoted data: every character outside printable
 * ASCII becomes `?` and double quotes become single ones, so no name can start a line of its own
 * or read as Seti's words; a long name is cut from its start.
 */
function quotedPath(rel: string): string {
  const plain = rel.replace(UNPRINTABLE, '?').replaceAll('"', "'")
  const start = Math.max(0, plain.length - PATH_MAX)
  return start === 0 ? `"${plain}"` : `"...${plain.slice(start + 3)}"`
}

function rootWords(root: StoredRoot): string {
  const size = `${root.capped ? 'at least ' : ''}${formatBytes(root.bytes)}`
  const against = overQuota(root)
    ? `, over its ${formatBytes(ROOT_SOFT_QUOTA_BYTES)} soft quota`
    : ` of its ${formatBytes(ROOT_SOFT_QUOTA_BYTES)} soft quota`
  const biggest = root.biggest.map((folder) => `${quotedPath(folder.path)} (${formatBytes(folder.bytes)})`)
  const largest = biggest.length === 0 ? '' : `; its largest folders are ${biggest.join(', ')}`
  return `Your root holds ${size}${against}${largest}.`
}

function clonesWords(stale: StaleList): string {
  const named = stale.rows.map((row) => `${quotedPath(row.path)} (${row.kept})`)
  const more = stale.total - stale.rows.length
  const rest = more > 0 ? `, and ${String(more)} more` : ''
  return `Clones in it older than a week that only you can clear: ${named.join(', ')}${rest}.`
}

/**
 * One line for an agent whose root is over its soft quota or holds clones older than a week it
 * keeps: the root's size against the quota, its largest folders and up to five of those clones,
 * each with why it stays. Paths are relative to the agent's own root; null with nothing to say.
 */
export async function storageContext(taskId: string): Promise<string | null> {
  const task = await tasks.get(taskId)
  if (task === undefined || typeof task.root !== 'string') {
    return null
  }
  const root = rootMeasure({ id: task.id, title: task.title, root: task.root }, Date.now(), WALK_MS)
  const stale = (await staleClones.byTask(CLONES_SHOWN, task.id)).get(task.id)
  const over = root !== null && overQuota(root)
  if (!over && stale === undefined) {
    return null
  }
  const parts = [
    'Storage (paths in your root):',
    root === null ? null : rootWords(root),
    stale === undefined ? null : clonesWords(stale),
    'Commit and push, or remove, what you no longer need.',
  ]
  const line = parts.filter((part) => part !== null).join(' ')
  return clip(line, LINE_MAX)
}
