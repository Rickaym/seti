/** Text before or after a heredoc's opener that every shell reads one way: plain or quoted words. */
const TEXT = String.raw`(?:[^\n'"#\x60\\$()[\]{}<]|'[^'\n]*'|"[^"\n\x60\\$]*")*`
/** Command lines, a heredoc's opener (or `"$(cat <<'EOF'`), its body, and its delimiter line. */
const HEREDOC = new RegExp(
  String.raw`((?:${TEXT}\n)*${TEXT})(?:"\$\(cat )?<<[ \t]*(['"]?)(\w[\w-]*)\2(?=[\s;|&>])(${TEXT})\n` +
    String.raw`((?:(?!\t*\3)[^\n]*\n)*)\3(?=\n|$)`,
  'y',
)
/** Programs that never run a heredoc on their input, or passed on by `cat`, as shell commands. */
const TAKES_DATA = /^\s*(?:$|(?:apply_patch|cat|cd|gh|git|mkdir|node|python3?|tee)(?:\s|$))/
/** What a shell still runs, or joins across lines, in a heredoc whose delimiter has no quotes. */
const EXPANDS = /[\\`]|\$\(/

/**
 * The line without the heredoc bodies that are surely data. A body stays when a shell may read
 * it, or when anything before it could make a shell end it elsewhere than Seti does.
 */
export function withoutData(line: string): string {
  let kept = ''
  let at = 0
  for (;;) {
    HEREDOC.lastIndex = at
    const found = HEREDOC.exec(line)
    const [whole = '', before = '', quote = '', , after = '', body = ''] = found ?? []
    const takes = `${before} ${after}`.split(/[\n;|&]/).every((command) => TAKES_DATA.test(command))
    if (found === null || !takes || (quote === '' && EXPANDS.test(body))) {
      return kept + line.slice(at)
    }
    const end = at + whole.length
    const delimiter = end - (found[3]?.length ?? 0)
    kept += line.slice(at, delimiter - body.length) + line.slice(delimiter, end)
    at = end
  }
}

/** Arithmetic in full: no bracket, path or quote, and no two words side by side, as a command has. */
const ARITHMETIC = /^\([\w\s$+*%<>=!&|?:,;-]*\)$/

/** Whether the text between the brackets at `from - 1` and `to` is arithmetic: `((a>b))`. */
export function isArithmetic(line: string, from: number, to: number): boolean {
  const text = line.slice(from, to)
  return (
    line[from - 1] === '(' &&
    !'<>'.includes(line[from - 2] ?? ' ') &&
    ARITHMETIC.test(text) &&
    !/[\w$]\s+[\w$]/.test(text)
  )
}
