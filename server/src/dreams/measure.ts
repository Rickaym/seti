import type { MemoryMeasure } from '@seti/shared'
import type { MemorySnapshot } from './memory-snapshot.js'

/** How many lines of MEMORY.md every session of the agent loads. */
const LOADED_LINES = 200

/** A memory folder's size, its files, and the index every session loads, from its snapshot. */
export function measureMemory(snapshot: MemorySnapshot): MemoryMeasure {
  let bytes = 0
  for (const file of snapshot.values()) {
    bytes += Buffer.byteLength(file.text)
  }
  const index = snapshot.get('MEMORY.md')?.text ?? ''
  const lines = index === '' ? [] : index.replace(/\n$/, '').split('\n')
  return {
    bytes,
    files: snapshot.size,
    index_lines: lines.length,
    loaded_bytes: Buffer.byteLength(lines.slice(0, LOADED_LINES).join('\n')),
  }
}
