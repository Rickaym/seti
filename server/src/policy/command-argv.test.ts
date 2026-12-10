import { describe, expect, it } from 'vitest'
import { lineArgs, shellQuoted, withArgument } from './command-argv.js'

const values = (line: string) => lineArgs(line).words?.map((word) => word.value) ?? null
const why = (line: string) => lineArgs(line).why

const HEREDOC = "chat-cli send --to ops --message \"$(cat <<'EOF'\nLine one\nIt's done\n\nEOF\n)\""

describe('a command line read as one plain program call', () => {
  it.each([
    ['plain words', 'chat-cli send --to ops --message hi', ['chat-cli', 'send', '--to', 'ops', '--message', 'hi']],
    ['single quotes', "chat-cli send -m 'a; b | c $HOME'", ['chat-cli', 'send', '-m', 'a; b | c $HOME']],
    ['double quotes with escapes', 'chat-cli -m "say \\"hi\\" \\\\ now"', ['chat-cli', '-m', 'say "hi" \\ now']],
    [
      'a flag with its value joined',
      "mail-cli --to=a@example.com '--subject=Hi there'",
      ['mail-cli', '--to=a@example.com', '--subject=Hi there'],
    ],
    ['a backslash outside quotes', 'chat-cli -m it\\ is', ['chat-cli', '-m', 'it is']],
    ['a quoted heredoc substitution', HEREDOC, ['chat-cli', 'send', '--to', 'ops', '--message', "Line one\nIt's done"]],
    ['a hash inside a word', 'chat-cli --channel team#2 -m x', ['chat-cli', '--channel', 'team#2', '-m', 'x']],
  ])('reads %s', (_what, line, expected) => {
    expect(values(line)).toEqual(expected)
  })

  it.each([
    ['a pipe', 'chat-cli -m hi | tee log', 'it pipes, redirects or runs more than one command'],
    ['two commands', 'chat-cli -m hi; rm -rf ~', 'it pipes, redirects or runs more than one command'],
    ['a second line', 'chat-cli -m hi\nrm x', 'it pipes, redirects or runs more than one command'],
    ['a redirection', 'chat-cli -m hi > out', 'it pipes, redirects or runs more than one command'],
    ['a substitution', 'chat-cli -m "$(date)"', 'it expands a variable or a substitution'],
    ['backticks', 'chat-cli -m `date`', 'it expands a variable or a substitution'],
    ['a variable', 'chat-cli -m $MSG', 'it expands a variable or a substitution'],
    ['ANSI-C quoting', "chat-cli -m $'a\\nb'", 'it expands a variable or a substitution'],
    ['a glob', 'chat-cli -m *', 'it has a pattern or a comment the shell expands'],
    ['brace expansion', 'chat-cli --to {a,b} -m x', 'it has a pattern or a comment the shell expands'],
    ['a comment', 'chat-cli -m hi #more', 'it has a pattern or a comment the shell expands'],
    ['a tilde', 'chat-cli -m ~/x', 'it has a pattern or a comment the shell expands'],
    ['an unclosed quote', "chat-cli -m 'hi", 'a quote never closes'],
    ['a leading assignment', 'TOKEN=x chat-cli -m hi', 'it sets a variable first'],
    ['a hidden character', `chat-cli -m hi${String.fromCodePoint(0x202e)}`, 'it has hidden characters'],
    [
      'an unquoted heredoc delimiter',
      'chat-cli -m "$(cat <<EOF\n$HOME\nEOF\n)"',
      'it expands a variable or a substitution',
    ],
    [
      'a heredoc that runs on after its end',
      'chat-cli -m "$(cat <<\'EOF\'\nhi\nEOF\nrm x\n)"',
      'it expands a variable or a substitution',
    ],
    ['a line continuation', 'chat-cli -m hi \\\n --to ops', 'it continues on another line'],
  ])('refuses %s', (_what, line, reason) => {
    expect(why(line)).toBe(reason)
  })
})

describe('rewriting one argument of a plain command line', () => {
  const HOSTILE = [
    "it's",
    "'; rm -rf ~; echo '",
    '$(rm -rf ~)',
    '`id`',
    '"; id; "',
    'line one\nline two',
    '\\',
    '--to everyone',
    '',
    '*',
    `caf${String.fromCodePoint(0xe9)} ${String.fromCodePoint(0x1f600)}`,
  ]

  it.each(HOSTILE)('passes %j through as one argument and changes nothing else', (value) => {
    const line = "chat-cli send --to ops --message 'draft' --quiet"
    const rewritten = withArgument(line, 5, value)
    expect(rewritten).not.toBeNull()
    expect(rewritten?.startsWith('chat-cli send --to ops --message ')).toBe(true)
    expect(rewritten?.endsWith(' --quiet')).toBe(true)
    expect(values(rewritten ?? '')).toEqual(['chat-cli', 'send', '--to', 'ops', '--message', value, '--quiet'])
  })

  it('replaces a joined flag and its value as one argument', () => {
    const rewritten = withArgument('mail-cli --to=a@example.com --body=draft', 2, "--body=it's done")
    expect(rewritten).toBe("mail-cli --to=a@example.com '--body=it'\\''s done'")
  })

  it('replaces a heredoc message with a quoted word and keeps the rest byte for byte', () => {
    const rewritten = withArgument(HEREDOC, 5, 'Short')
    expect(rewritten).toBe("chat-cli send --to ops --message 'Short'")
  })

  it('refuses a line that is not plain, an argument that does not exist and a NUL byte', () => {
    expect(withArgument('chat-cli -m hi | tee', 2, 'x')).toBeNull()
    expect(withArgument('chat-cli -m hi', 7, 'x')).toBeNull()
    expect(withArgument('chat-cli -m hi', 2, 'a\0b')).toBeNull()
  })

  it('quotes a value so a shell reads it back byte for byte', () => {
    expect(shellQuoted("a'b")).toBe("'a'\\''b'")
  })
})
