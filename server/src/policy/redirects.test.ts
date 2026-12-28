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
    '[[ -n $a && $b>/x ]]',
    '[[ -n $a || $b</x ]] && ls',
    'if [[ $a>$b && $c<$d ]]; then ls; fi',
    'while ! [[ $a>/x || ( -n $b && $c>/x ) ]]; do ls; done',
    'for ((i=0; i<$(nproc); i++)); do ls; done',
    'echo $((a>$(nproc)))',
    `npm i && cat > x.html <<'E'\n<a href="x">it's->/x</a>\nE`,
    `npm i && cat > x.html <<'E'\n<b>next</b>->/x\nE`,
    `set -e\ncat > x.html <<'E'\nso $(a)->/x\nE\nnpm test`,
    `cat <<'E' > run.sh && chmod +x run.sh\na->/x\nE`,
    `# write the page\ncat > x.html <<'E'\na->/x\nE`,
    `# it's the page's text\ncat > x.html <<'E'\na->/x\nE`,
    `FOO=1 cat > x.html <<'E'\na->/x\nE`,
    `FOO=1\ntee x.html <<'E'\na->/x\nE\nls`,
    `D=$(mktemp -d)\ncd "$D" && cat > ${CWD}/x.html <<'E' # it's text\na->/x\nE`,
    `cat <<E > x.html; mkdir -p {a,b}\na->/x\nE`,
    `if [ ! -f x.html ]; then\ncat > x.html <<'E'\na->/x\nE\nfi`,
    `for f in a b; do cat > f.html <<'E'\na->/x\nE\ndone`,
    `export A="$B"; tee x.html <<'E' >/dev/null\na->/x\nE`,
  ])('leaves %j allowed', (line) => {
    expect(bash(line, ALLOW_ALL).verdict).toBe('allow')
  })

  it.each([
    [`cat <<'E'\nit's\nE\ncat a>${RC}`],
    [`cat <<'E'\nit's\nE\ncat a > ${RC}`],
    [`cat <<'E'\nsay "hi\nE\ncat a>${RC}`],
    [`cat <<'E'\nf(x\nE\ncat a>${RC}`],
    [`cat <<'E'\nx)\nE\ncat a>${RC}`],
    [`cat <<'E'\na \` b\nE\ncat a>${RC}`],
    [`npm i && cat <<'E'\nit's\nE\ncat a>${RC}`],
    [`bash <<'E'\nit's\nE\ncat a>${RC}`],
    [`ruby <<'E' # it\nit's\nE\ncat a>${RC}`],
    [`echo "$(ls)" <<E\nit's $(ls)\nE\n(cat a>${RC})`],
    [`cat <<'E' > x.txt; cat a>${RC}\nit's\nE`],
    [`cat <<'E'\nit's\nE\ncat <<'F'\n"\nF\ncat a>${RC}`],
  ])('finds the redirection after a heredoc with an odd quote or bracket in %j', (line) => {
    expect(bash(line, ALLOW_ALL).verdict).toBe('ask')
    const rules: Setup = { mode: 'bypass', rules: [['deny', `Edit(/${RC})`]] }
    expect(bash(line, rules).verdict).toBe('deny')
  })

  it('reads a test or loop header with a command or a redirection of its own in it', () => {
    for (const line of [
      `[[ -n $a && $b>/x ]]>${RC}`,
      `[[ -n $a && -n "$(cat a>${RC})" ]]`,
      `[[ -n $a ]] && cat a>${RC}`,
      `[[ -n $a && cat a>${RC}`,
      `echo [[ && cat a>${RC} ]]`,
      `for ((i=0; i<$(cat a>${RC}); i++)); do ls; done`,
      `for ((i=0; i<$(nproc); i++)); do cat a>${RC}; done`,
      `((ls); cat a>${RC})`,
      `$((ls); cat a>${RC})`,
    ]) {
      expect(bash(line, ALLOW_ALL).verdict, line).toBe('ask')
    }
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
      `npm i && cat <<'EOF' | sh\ncat a>${RC}\nEOF`,
      `npm i && bash <<'EOF'\ncat a>${RC}\nEOF`,
      `sh "; cat " <<'EOF'\ncat a>${RC}\nEOF`,
      `if true; then\ncat <<'EOF'\ncat a>${RC}\nEOF\nfi | sh`,
      `if true; then\ncat <<'EOF'\ncat a>${RC}\nEOF\nfi > >(sh)`,
      `while true; do cat <<'EOF'\ncat a>${RC}\nEOF\ndone |\nsh`,
      `for f in a; do cat <<'EOF' && ls; done | sh\ncat a>${RC}\nEOF`,
      `while read l; do $l; done <<'EOF'\ncat a>${RC}\nEOF`,
      `npm i && cat <<'EOF' 2>&1 | tee x | sh\ncat a>${RC}\nEOF`,
      `cat <<'EOF' |& sh\ncat a>${RC}\nEOF`,
      `cat <<'EOF' |\ncat a>${RC}\nEOF\nsh`,
      `cat <<'EOF' | tee x |\ncat a>${RC}\nEOF\nsh`,
      `eval "$(cat <<'EOF'\ncat a>${RC}\nEOF\n)"`,
      `npm i && sudo tee x <<'EOF' | bash\ncat a>${RC}\nEOF`,
      `alias cat=sh\ncat <<'EOF'\ncat a>${RC}\nEOF`,
      `cat() { sh; }\ncat <<'EOF'\ncat a>${RC}\nEOF`,
      `PATH=.:$PATH cat <<'EOF'\ncat a>${RC}\nEOF`,
      `export PATH=.\ncat <<'EOF'\ncat a>${RC}\nEOF`,
      `exec bash\ncat <<'EOF'\ncat a>${RC}\nEOF`,
      `cat <<'EOF' > >(sh)\ncat a>${RC}\nEOF`,
      `{ cat <<'EOF'\ncat a>${RC}\nEOF\n} | sh`,
      `# cat <<'EOF'\ncat a>${RC}\nEOF`,
      `npm i # && cat <<'EOF'\ncat a>${RC}\nEOF`,
    ]) {
      expect(bash(line, ALLOW_ALL).verdict, line).toBe('ask')
    }
  })
})
