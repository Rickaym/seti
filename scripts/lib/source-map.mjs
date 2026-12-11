const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const DIGIT = new Map(Array.from({ length: BASE64.length }, (_, index) => [BASE64.charAt(index), index]))

/**
 * Each generated line's segment columns and their source indexes, from a source map's `mappings`;
 * names and original positions are skipped since only the source file matters here.
 * @param {string} mappings
 * @returns {{ columns: number[], sources: number[] }[]}
 */
function decodeMappings(mappings) {
  /** @type {{ columns: number[], sources: number[] }[]} */
  const lines = []
  let source = 0
  for (const line of mappings.split(';')) {
    /** @type {{ columns: number[], sources: number[] }} */
    const decoded = { columns: [], sources: [] }
    let column = 0
    for (const segment of line.split(',')) {
      if (segment === '') {
        continue
      }
      const fields = decodeVlq(segment)
      column += fields[0] ?? 0
      if (fields.length >= 4) {
        source += fields[1] ?? 0
        decoded.columns.push(column)
        decoded.sources.push(source)
      }
    }
    lines.push(decoded)
  }
  return lines
}

/**
 * @param {string} segment
 * @returns {number[]}
 */
function decodeVlq(segment) {
  /** @type {number[]} */
  const values = []
  let value = 0
  let shift = 0
  for (const char of segment) {
    const digit = DIGIT.get(char)
    if (digit === undefined) {
      throw new Error(`a source map holds a character outside base64: ${char}`)
    }
    value += (digit & 31) << shift
    if ((digit & 32) !== 0) {
      shift += 5
      continue
    }
    values.push((value & 1) === 1 ? -(value >>> 1) : value >>> 1)
    value = 0
    shift = 0
  }
  return values
}

/**
 * Offsets in the generated code where each line starts.
 * @param {string} code
 * @returns {number[]}
 */
function lineStarts(code) {
  const starts = [0]
  for (let i = code.indexOf('\n'); i !== -1; i = code.indexOf('\n', i + 1)) {
    starts.push(i + 1)
  }
  return starts
}

/**
 * The index of the last item not greater than the target, or -1.
 * @param {number[]} sorted
 * @param {number} target
 */
function lastAtMost(sorted, target) {
  let low = 0
  let high = sorted.length - 1
  let found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if ((sorted[mid] ?? 0) <= target) {
      found = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }
  return found
}

/**
 * The source index a generated position maps to: the nearest segment at or before it, on its own
 * line or, failing that, at the end of an earlier one.
 * @param {{ columns: number[], sources: number[] }[]} lines
 * @param {number} line
 * @param {number} column
 * @returns {number | undefined}
 */
function sourceAt(lines, line, column) {
  for (let at = line; at >= 0; at--) {
    const decoded = lines[at]
    if (decoded === undefined) {
      continue
    }
    const index = at === line ? lastAtMost(decoded.columns, column) : decoded.columns.length - 1
    if (index !== -1) {
      return decoded.sources[index]
    }
  }
  return undefined
}

/**
 * The original source file of each given offset in a generated script, where the map names one.
 * @param {string} code the generated script
 * @param {{ mappings: string, sources: string[] }} map its source map
 * @param {Iterable<number>} offsets
 * @returns {Map<number, string>}
 */
export function sourcesAt(code, map, offsets) {
  const lines = decodeMappings(map.mappings)
  const starts = lineStarts(code)
  /** @type {Map<number, string>} */
  const found = new Map()
  for (const offset of offsets) {
    const line = lastAtMost(starts, offset)
    const source = sourceAt(lines, line, offset - (starts[line] ?? 0))
    const name = source === undefined ? undefined : map.sources[source]
    if (name !== undefined) {
      found.set(offset, name)
    }
  }
  return found
}
