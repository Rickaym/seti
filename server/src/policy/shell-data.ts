const VARIABLE = String.raw`\$\w|\$\{\w+\}`
/** A variable, or a substitution with nothing quoted or nested in it. */
const EXPANSION = String.raw`${VARIABLE}|\$\((?:[^\n'"#\x60\\$()<]|\$\w)*\)`
/** A quoted string every shell reads one way: no escape, and only these expansions in it. */
const quoted = (expansions: string) => String.raw`'[^'\n]*'|"(?:[^"\n\x60\\$]|${expansions})*"`
const QUOTED = quoted(EXPANSION)
/** The brackets of a test, or a list in braces. */
const BRACKETS = String.raw`(?<!\S)\[\[?(?=\s)|(?<=\s)\]\]?(?=[\s;]|$)|\{[\w,./-]*\}`
/** Text before or after a heredoc's opener that every shell reads one way: plain or quoted words. */
const TEXT = String.raw`(?:[^\n'"#\x60\\$()[\]{}<]|${EXPANSION}|${BRACKETS}|${QUOTED})*`
const COMMENT = String.raw`(?:(?<!\S)#[^\n]*)?`
/** Command lines, a heredoc's opener (or `"$(cat <<'EOF'`), its body, and its delimiter line. */
const HEREDOC = new RegExp(
  String.raw`((?:${TEXT}${COMMENT}\n)*${TEXT})(?:"\$\(cat )?<<[ \t]*(['"]?)(\w[\w-]*)\2(?=[\s;|&>])(${TEXT})${COMMENT}\n` +
    String.raw`((?:(?!\t*\3)[^\n]*\n)*)\3(?=\n|$)`,
  'y',
)
/** Programs that never run a heredoc on their input, or passed on by `cat`, as shell commands. */
const TAKES_DATA = new Set(['', 'apply_patch', 'cat', 'cd', 'gh', 'git', 'mkdir', 'node', 'python', 'python3', 'tee'])
/** Commands that change what a later name runs, or that Seti does not read past. */
const CHANGES_NAMES = new Set(
  '. alias builtin case command coproc enable eval exec function hash select source time trap'.split(' '),
)
/** Words that open a block, whose output a pipe after its end may hand to a shell. */
const BLOCK = /^\s*(?:(?:do|elif|else|for|if|then|until|while|!)(?:\s+|$))+/
const ASSIGNMENTS = /^\s*(?:\w+=\S*\s+)*/

/** The first word of a command past block words and assignments, '' for none. */
const programOf = (command: string) =>
  command
    .replace(BLOCK, '')
    .replace(ASSIGNMENTS, '')
    .split(/[\s<>]/, 1)[0] ?? ''

/** What a shell still runs, or joins across lines, in a heredoc whose delimiter has no quotes. */
const EXPANDS = /[\\`]|\$\(/

const BLANKED = new RegExp(String.raw`${QUOTED}|${EXPANSION}|(?<!\S)#[^\n]*`, 'g')

/** Text with its strings and expansions blanked, its comments gone, and `&` and `|` as operators. */
const operatorsOf = (text: string) =>
  text
    .replace(BLANKED, (found) => (found.startsWith('#') ? '' : "''"))
    .replace(/[<>]&|&>|>\|/g, '>')
    .replaceAll('|&', '|')

/**
 * Whether the command a heredoc opens in only takes it as data, with every one it pipes into:
 * `before` and `after` are what surrounds its opener, `below` what follows its body.
 */
function takesData(before: string, after: string, below: string): boolean {
  const lead = operatorsOf(before).split(/[\n;|&]/)
  const [rest = '', ...others] = operatorsOf(after).split(/&&|\|\||[;&]/)
  const [own = '', ...piped] = rest.split('|')
  const takers = [`${lead.pop() ?? ''}${own}`, ...piped]
  const all = [...lead, ...takers, ...others]
  return (
    takers.every((command) => TAKES_DATA.has(programOf(command))) &&
    piped.every((command) => command.trim() !== '') &&
    !all.some((command) => CHANGES_NAMES.has(programOf(command)) || /\bpath\+?=/i.test(command)) &&
    !(all.some((command) => BLOCK.test(command)) && /\||>\(/.test(`${after}${below}`))
  )
}

/** A `[[` test where a command starts, which runs nothing: its `<`, `>`, `&&` and `||` compare. */
const TEST = new RegExp(
  String.raw`(?<=(?:^|[\n;&|])[ \t]*(?:(?:if|elif|while|until|then|do|else|!)[ \t]+)*)` +
    String.raw`\[\[[ \t](?:[^\n'"#\x60\\$;[\]{}()]|(?<=\s)\((?=\s)|(?<=\s)\)|${VARIABLE}|${quoted(VARIABLE)})*[ \t]\]\](?=[\s;&|]|$)`,
  'g',
)

/**
 * The line without its `[[` tests and the heredoc bodies that are surely data. A body stays when
 * a shell may read it, or when anything before it could make a shell end it elsewhere than Seti
 * does.
 */
export function withoutData(line: string): string {
  let kept = ''
  let at = 0
  for (;;) {
    HEREDOC.lastIndex = at
    const found = HEREDOC.exec(line)
    const [whole = '', before = '', quote = '', , after = '', body = ''] = found ?? []
    const end = at + whole.length
    if (found === null || !takesData(before, after, line.slice(end)) || (quote === '' && EXPANDS.test(body))) {
      return (kept + line.slice(at)).replace(TEST, '[[ ]]')
    }
    const delimiter = end - (found[3]?.length ?? 0)
    kept += line.slice(at, delimiter - body.length) + line.slice(delimiter, end)
    at = end
  }
}

/** Arithmetic in full: no bracket, path or quote, and no two words side by side, as a command has. */
const ARITHMETIC = /^\([\w\s$+*%<>=!&|?:,;-]*\)$/
/** A substitution with no bracket in it, which is one number to the arithmetic around it. */
const SUBSTITUTION = /\$\([^()]*\)/g

/** The substitutions arithmetic runs, as a line of their own. */
export const substitutions = (text: string): string => (text.match(SUBSTITUTION) ?? []).join(' ')

/** Whether the text between the brackets at `from - 1` and `to` is arithmetic: `((a>b))`. */
export function isArithmetic(line: string, from: number, to: number): boolean {
  const text = line.slice(from, to).replace(SUBSTITUTION, '0')
  return (
    line[from - 1] === '(' &&
    !'<>'.includes(line[from - 2] ?? ' ') &&
    ARITHMETIC.test(text) &&
    !/[\w$]\s+[\w$]/.test(text)
  )
}
