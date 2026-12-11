import fs from 'node:fs'
import { CHANGE_DIFF_BYTES_MAX } from '@seti/shared'
import { openChecked } from '../task-files.js'

/** git's own test: a NUL byte in the first 8000 bytes makes a file binary. */
const BINARY_SNIFF = 8000

/** A file git does not track yet, read for its lines; null text for a binary or too large file. */
export interface NewFile {
  binary: boolean
  tooLarge: boolean
  text: string | null
}

/** Reads a new file at its checked real path up to the diff limit, never through a swapped link. */
export function readNewFile(real: string): NewFile {
  const fd = openChecked(real)
  try {
    const size = fs.fstatSync(fd).size
    if (size > CHANGE_DIFF_BYTES_MAX) {
      return { binary: false, tooLarge: true, text: null }
    }
    const bytes = fs.readFileSync(fd)
    if (bytes.subarray(0, BINARY_SNIFF).includes(0)) {
      return { binary: true, tooLarge: false, text: null }
    }
    return { binary: false, tooLarge: false, text: bytes.toString('utf8') }
  } finally {
    fs.closeSync(fd)
  }
}

/** The lines of a text as git counts them: a last line without a newline still counts. */
export function textLines(text: string): string[] {
  if (text === '') {
    return []
  }
  const lines = text.split('\n')
  return text.endsWith('\n') ? lines.slice(0, -1) : lines
}
