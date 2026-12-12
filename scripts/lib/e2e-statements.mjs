/** Reads the top-level statements of Prettier-formatted TypeScript, one header line each. */

const COMMENT = /^\s*(\/\/|\/\*|\*)/
const CONTINUES = /^[\s})\]]/
const NAMED =
  /^(?:export )?(?:default )?(?:declare )?(?:async )?(?:function\*? |const |let |var |class |abstract class |type |interface )(\w+)/
const DECLARES = ['function ', 'async function ', 'class ', 'abstract class ', 'type ', 'interface ', 'declare ']
const LISTS = ['import ', 'export {', 'export type {', 'export * ']
const WRAPPED = /^(React\.)?(memo|forwardRef|lazy)\(/
const ARROW = /^\w+ =>/

/**
 * @typedef {object} Statement
 * @property {number} start zero-based line of its header
 * @property {number} end zero-based line after its last
 * @property {string | null} name what it declares, or null for an import list or a bare statement
 * @property {boolean} exported
 * @property {boolean} imports an import or export list, which runs nothing of its own
 * @property {boolean} callable a function, class or type: its body runs only when called, if ever
 */

/**
 * Whether a statement holds code that runs only when called, or a type.
 * @param {string} header the statement's first line
 */
function runsOnCall(header) {
  const statement = header.replace(/^export (default )?/, '')
  if (DECLARES.some((start) => statement.startsWith(start))) {
    return true
  }
  if (!statement.startsWith('const ') && !statement.startsWith('let ')) {
    return false
  }
  const equals = statement.indexOf(' = ')
  const value = equals === -1 ? '' : statement.slice(equals + 3)
  return (
    value.startsWith('(') ||
    value.startsWith('async ') ||
    value.startsWith('function') ||
    ARROW.test(value) ||
    WRAPPED.test(value)
  )
}

/**
 * @param {string} line
 */
const isHeader = (line) => line.trim() !== '' && !CONTINUES.test(line) && !COMMENT.test(line)

/**
 * @param {string[]} lines the file, one entry per line
 * @returns {Statement[]}
 */
function statementsOf(lines) {
  const starts = lines.flatMap((line, index) => (isHeader(line) ? [index] : []))
  return starts.map((start, i) => {
    const header = lines[start] ?? ''
    return {
      start,
      end: starts[i + 1] ?? lines.length,
      name: NAMED.exec(header)?.[1] ?? null,
      exported: header.startsWith('export '),
      imports: LISTS.some((list) => header.startsWith(list)),
      callable: runsOnCall(header),
    }
  })
}

/**
 * Whether any line outside comments names one of the given declarations.
 * @param {string[]} lines
 * @param {Set<string>} names
 */
export function mentionsAny(lines, names) {
  return lines.some((line) => !COMMENT.test(line) && (line.match(/\b\w+\b/g) ?? []).some((word) => names.has(word)))
}

/**
 * @param {string[]} lines
 * @param {Statement} statement
 * @param {Set<string>} names
 */
function mentions(lines, statement, names) {
  return mentionsAny(lines.slice(statement.start, statement.end), names)
}

/**
 * @typedef {object} Reach
 * @property {Set<string>} names the declarations a change reaches, inside the file
 * @property {boolean} bare it reaches a bare top-level statement, such as a call on import
 */

/**
 * The declarations of a file that the seed names reach, following each declaration that mentions
 * a reached name, so a change to a private constant reaches the exported table built from it.
 * @param {string[]} lines
 * @param {Statement[]} statements
 * @param {Set<string>} seeds
 * @param {boolean} bare
 * @returns {Reach}
 */
function closure(lines, statements, seeds, bare) {
  const names = new Set(seeds)
  let reach = bare
  for (let grew = true; grew;) {
    grew = false
    for (const statement of statements) {
      if (statement.imports || (statement.name !== null && names.has(statement.name))) {
        continue
      }
      if (mentions(lines, statement, names)) {
        if (statement.name === null) {
          reach = true
        } else {
          names.add(statement.name)
          grew = true
        }
      }
    }
  }
  return { names, bare: reach }
}

/**
 * The declarations that the given one-based lines change, and all that read them.
 * @param {string[]} lines the file, one entry per line
 * @param {number[]} changed one-based line numbers
 * @returns {Reach}
 */
export function reachOfLines(lines, changed) {
  const statements = statementsOf(lines)
  /** @type {Set<string>} */
  const seeds = new Set()
  let bare = false
  for (const number of changed) {
    const line = lines[number - 1] ?? ''
    const statement = statements.findLast((each) => each.start <= number - 1)
    if (line.trim() === '' || COMMENT.test(line) || statement === undefined || statement.imports) {
      continue
    }
    if (statement.name === null) {
      bare = true
    } else {
      seeds.add(statement.name)
    }
  }
  return closure(lines, statements, seeds, bare)
}

/**
 * The declarations of a file that mention any of the imported names, and all that read them.
 * @param {string[]} lines
 * @param {Set<string>} imported
 * @returns {Reach}
 */
export function reachOfNames(lines, imported) {
  const statements = statementsOf(lines)
  /** @type {Set<string>} */
  const seeds = new Set()
  let bare = false
  for (const statement of statements) {
    if (!statement.imports && mentions(lines, statement, imported)) {
      if (statement.name === null) {
        bare = true
      } else {
        seeds.add(statement.name)
      }
    }
  }
  return closure(lines, statements, seeds, bare)
}

/**
 * Whether a change reaches a value other modules read on import: an exported constant, or a bare
 * statement such as a call. A change that reaches only functions shows in the coverage of
 * the specs that call them, so it needs no wider selection.
 * @param {string[]} lines the file, one entry per line
 * @param {number[]} changed one-based line numbers
 */
export function touchesTopLevel(lines, changed) {
  const reach = reachOfLines(lines, changed)
  if (reach.bare) {
    return true
  }
  return statementsOf(lines).some(
    (statement) =>
      statement.exported && !statement.callable && statement.name !== null && reach.names.has(statement.name),
  )
}
