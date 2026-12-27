import { describe, expect, it } from 'vitest'
import { bash, CWD, type Setup } from './policy-fixtures.js'
import { commandShape, denyForms } from './shell-forms.js'
import { splitShell } from './shell-split.js'

const RC = '/home/me/.bashrc'
const ALLOW_CAT: Setup = { mode: 'ask', sandboxed: false, rules: [['allow', 'Bash(cat:*)']] }
const ALLOW_ALL: Setup = { mode: 'ask', sandboxed: false, rules: [['allow', 'Bash']] }

describe('a redirection written against the word before it', () => {
  it.each([
    [`cat a>${RC}`, ['cat', 'a'], [['out', RC]]],
    ['cat a>>log', ['cat', 'a'], [['out', 'log']]],
    ['cat a>|log', ['cat', 'a'], [['out', 'log']]],
    ['cat a&>log', ['cat', 'a'], [['out', 'log']]],
    ['cat a&>>log', ['cat', 'a'], [['out', 'log']]],
    ['cat a>&log', ['cat', 'a'], [['out', 'log']]],
    ['cat a<>log', ['cat', 'a'], [['in', 'log']]],
    ['cat<in', ['cat'], [['in', 'in']]],
    ['cat<<<text>log', ['cat'], [['out', 'log']]],
    ['cat<<EOF>log', ['cat'], [['out', 'log']]],
    ['cat 2>x', ['cat'], [['out', 'x']]],
    ['cat a2>x', ['cat', 'a2'], [['out', 'x']]],
    ['cat \\2>x', ['cat', '2'], [['out', 'x']]],
    ['cat "2">x', ['cat', '2'], [['out', 'x']]],
    ['cat a\\&>x', ['cat', 'a&'], [['out', 'x']]],
    ['cat {fd}>x', ['cat'], [['out', 'x']]],
    ['cat a> x', ['cat', 'a'], [['out', 'x']]],
    [
      'cat a>x>y',
      ['cat', 'a'],
      [
        ['out', 'x'],
        ['out', 'y'],
      ],
    ],
    [
      'cat a>x 2>&1>y',
      ['cat', 'a'],
      [
        ['out', 'x'],
        ['out', 'y'],
      ],
    ],
    ["cat 'a'>'x y'", ['cat', 'a'], [['out', 'x y']]],
    ['cat $(ls)>x', ['cat', '$(ls)'], [['out', 'x']]],
    ['(cat a)>x', ['(cat', 'a)'], [['out', 'x']]],
    ['echo ${x:-(} a>x', ['echo', '${x:-(}', 'a'], [['out', 'x']]],
    ['[[ -n a ]]>x', ['[[', '-n', 'a', ']]'], [['out', 'x']]],
    ['echo [[ a>x ]]', ['echo', '[[', 'a', ']]'], [['out', 'x']]],
  ])('reads %s as the shell does', (command, words, redirects) => {
    const shape = commandShape(command)
    expect(shape.words).toEqual(words)
    expect(shape.redirects.map(({ dir, target }) => [dir, target])).toEqual(redirects)
  })

  it.each([
    'echo "a>b"',
    "echo 'a>b'",
    "jq '.a>1' f",
    "awk '$1>2' f",
    'grep --flag=a\\>b f',
    '[[ a>b ]]',
    'echo $((a>b))',
    'echo $(cat a>b)',
    'echo `cat a>b`',
    'echo "$(printf "%s->%s" a b)"',
    'echo ${x##*>}',
    'echo "${x%%<*}"',
    'diff a<(ls)',
  ])('finds none in %s', (command) => {
    expect(commandShape(command).redirects).toEqual([])
  })

  it('holds a write outside the folder or to a protected file, glued or spaced', () => {
    for (const line of [`cat a > ${RC}`, `cat a>${RC}`, `cat a2>${RC}`, 'cat a>.git/config', 'cat a>$HOME/x']) {
      expect(bash(line, ALLOW_CAT).verdict, line).toBe('ask')
    }
    expect(bash('cat a>out.txt', ALLOW_CAT).verdict).toBe('allow')
    expect(bash('cat a>/dev/null', ALLOW_CAT).verdict).toBe('allow')
  })

  it('holds one a nested shell, a group, a substitution or a loop runs', () => {
    for (const line of [
      `(cat a>${RC})`,
      `(cat a)>${RC}`,
      `{ cat a; }>${RC}`,
      `echo "$(cat a>${RC})"`,
      `for f in a; do cat a; done>${RC}`,
      `echo $(( $(cat a>${RC}) + 1 ))`,
      `((cat a>${RC}) )`,
      `[[ -n "$(cat a>${RC})" ]]`,
    ]) {
      expect(bash(line, ALLOW_ALL).verdict, line).toBe('ask')
    }
  })

  it('matches an Edit deny rule, and a deny rule on the command before it', () => {
    const rules: Setup = {
      mode: 'bypass',
      rules: [
        ['deny', 'Edit(./.env)'],
        ['deny', 'Bash(git push)'],
      ],
    }
    for (const line of ['printf x>.env', `printf x>${CWD}/.env`, 'git push>log', 'bash<<E\ngit push\nE']) {
      expect(bash(line, rules).verdict, line).toBe('deny')
    }
    expect(denyForms('sudo>log rm -rf x')).toContain('rm -rf x')
    expect(splitShell("bash -c 'git push'>log").all).toContain('git push')
  })
})

describe('text with < and > that is no redirection', () => {
  const PY = 'def f(a) -> list[int]:\n    return "</div>" if a>$b else [x for x in a if x<9]'

  it.each([
    `cat > a.py <<'EOF'\n${PY}\nEOF`,
    `cd src && cat > ${CWD}/a.py <<'EOF'\n${PY}\nEOF\npython3 a.py`,
    `cat <<'EOF' > a.py\nx->y[0]\nEOF\ncat <<'EOF' > b.py\nx->y[0]\nEOF`,
    'cd src && cat<<EOF\nhi\nEOF',
    `python3 - <<'PY'\n${PY}\nPY`,
    `gh pr create --body "$(cat <<'EOF'\nTurns x->y[0] around\nEOF\n)"`,
    'cd src && echo $((a>b))',
    'for ((i=0;i<$n;i++)); do echo hi; done',
    '[[ $a>$b ]]',
    'cd src && [[ a>b ]] && ls',
  ])('leaves %j allowed', (line) => {
    expect(bash(line, ALLOW_ALL).verdict).toBe('allow')
  })

  it('reads a heredoc a shell may run, or one Seti cannot be sure of, as commands', () => {
    for (const line of [
      `bash <<'EOF'\ncat a>${RC}\nEOF`,
      `cat <<'EOF' | sh\ncat a>${RC}\nEOF`,
      `cat <<EOF\n$(cat a>${RC})\nEOF`,
      `cat # <<EOF\ncat a>${RC}\nEOF`,
      `echo $((1<<EOF))\ncat a>${RC}\nEOF`,
      `echo \${x:1<<EOF}\ncat a>${RC}\nEOF}`,
      `x=$(cat <<'EOF')\ncat a>${RC}\nEOF`,
      `cat $(cat <<'EOF'\nhi\nEOF)\ncat a>${RC}\nEOF`,
      `git commit -m "$(cat <<'EOF'\nhi\nEOF)"\ncat a>${RC}\nEOF`,
      `cat <<EOF\nEO\\\nF\ncat a>${RC}\nEOF`,
      `cat <<'EOF'\ncat a>${RC}\nEOF\ncat a>${RC}`,
      `cat <<'EOF'\nhi\nEOF\ncat a>${RC}`,
    ]) {
      expect(bash(line, ALLOW_ALL).verdict, line).toBe('ask')
    }
  })
})
