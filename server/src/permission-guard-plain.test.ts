import { describe, expect, it } from 'vitest'
import { guardCommand, type GuardScope } from './permission-guard.js'

const scope: GuardScope = {
  home: '/home/me',
  roots: ['/home/me/work/app'],
  protectedDirs: ['/home/me/.ssh'],
  sandboxed: false,
}

const refused = (command: string) => guardCommand(command, scope) !== null

describe('--output that names a format', () => {
  it.each([
    'cd ~/other && aws sts get-caller-identity --output text',
    'cd ~/other && aws ec2 describe-vpcs --output=json | jq .',
    'cd ~/other && X=$(timeout 9 aws s3 ls --output "text")',
    'cd ~/other && az account show --output tsv',
    'cd ~/other && kubectl get pods --output wide',
    'cd ~/other && df --output=avail -h .',
  ])('lets %s through', (command) => {
    expect(refused(command)).toBe(false)
  })

  it.each([
    'cd ~/other && git log -1 --output text',
    'cd ~/other && curl https://example.com --output json',
    'cd ~/other && aws sts get-caller-identity --output text.txt',
    'cd ~/other && aws sts get-caller-identity --output ./text',
    'aws sts get-caller-identity --output ~/.bashrc',
    'aws sts get-caller-identity --output text --output ~/.bashrc',
    'aws sts get-caller-identity --output "$FORMAT"',
    'cd ~/other && kubectl get pods --output text',
    'cd ~/other && alias aws="git log"; aws --output text',
    'cd ~/other && aws sts get-caller-identity --output text; git log --output json',
  ])('still refuses %s', (command) => {
    expect(refused(command)).toBe(true)
  })
})

const text = (head: string, body: string, after = '') => `${head}\n${body}\nEOF${after}`

describe('text in a heredoc', () => {
  it.each([
    text("cat > notes.md <<'EOF'", 'Never use pkill or killall.'),
    text('cat > notes.md <<EOF', 'Never use pkill in $PROJECT.'),
    text("mkdir -p docs && cat >> docs/notes.md <<'EOF'", "run bash -c 'rm -rf ~/projects' never", '\necho ok'),
    text("tee notes.md <<'EOF'", '1. killall node'),
    text("cat > notes.md <<'EOF'", 'echo key >> ~/.ssh/authorized_keys', '\nchmod 600 notes.md; ls'),
    text("cat > notes.md <<'EOF'", 'BROWSER=x gh pr view'),
    `${text("cat > a.md <<'EOF'", 'pkill a')}\n${text('cat > b.md <<"EOF"', 'pkill b')}`,
    text("cat > notes.md <<'EOF'", 'pkill x', '\necho "$(date -u +%FT%TZ) done, rc=$?" >> log.md'),
  ])('is not a command: %s', (command) => {
    expect(refused(command)).toBe(false)
  })

  it.each([
    text('bash <<EOF', 'pkill node'),
    text("bash <<'EOF'", 'rm -rf ~/projects'),
    text("sh -s <<'EOF'", 'pkill node'),
    text("sudo -u me bash <<'EOF'", 'pkill node'),
    text("ssh host <<'EOF'", 'pkill node'),
    text("python3 <<'EOF'", 'pkill node'),
    text("cat <<'EOF' | sh", 'pkill node'),
    text("cat <<'EOF' |& sh", 'pkill node'),
    text("cat <<'EOF' |", 'pkill node', '\nsh'),
    text("tee run.sh <<'EOF' | bash", 'pkill node'),
    text("cat <<'EOF' | ssh host", 'pkill node'),
    text("bash -c \"$(cat <<'EOF'", 'pkill node', '\n)"'),
    text("eval \"$(cat <<'EOF'", 'pkill node', '\n)"'),
    text("bash <(cat <<'EOF'", 'pkill node', '\n)'),
    text("source /dev/stdin <<'EOF'", 'pkill node'),
    text("while read -r l; do $l; done <<'EOF'", 'pkill node'),
  ])('runs when a program that runs it reads it: %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    text('cat > notes.md <<EOF', '$(pkill node)'),
    text('cat > notes.md <<EOF', '`pkill node`'),
    text('cat > notes.md <<EOF', '$(rm -rf ~/projects)'),
    text('cat > notes.md <<EOF', '${X:-$(pkill node)}'),
    text('cat > notes.md <<EOF', "'$(pkill node)'"),
  ])('still runs its substitutions when unquoted: %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    text("cat > run.sh <<'EOF'", 'pkill node', '\nbash run.sh'),
    text("cat > run.sh <<'EOF'", 'pkill node', '\nchmod +x run.sh && ./run.sh'),
    text("cat > run.sh <<'EOF'", 'pkill node', '\n. ./run.sh'),
    text("cat > run.sh <<'EOF' && sh *.sh", 'pkill node'),
    text("cat > run.sh <<'EOF'", 'pkill node', '\necho $(sh run.sh)'),
    text("cat > run.sh <<'EOF'", 'pkill node', '\nfind . -name "*.sh" | xargs -n1 sh'),
    text("cat > Makefile <<'EOF'", 'all:\n\tpkill node', '\nmake'),
    text("PATH=.; cat > ls <<'EOF'", 'pkill node', '\nls'),
    text("alias cat=bash\ncat <<'EOF'", 'pkill node'),
    text("cat() { bash; }\ncat <<'EOF'", 'pkill node'),
    text("cat > ~/.local/bin/ls <<'EOF'", 'killall node', '\nls'),
    text("cat > ~/.local/bin/ls <<'EOF'", 'killall node', '\nchmod +x ~/.local/bin/ls; ls'),
    text("tee ~/.local/bin/ls <<'EOF'", 'killall node', '\nls'),
    text("tee -a notes.md ~/.local/bin/'ls' <<'EOF'", 'killall node', '\nls'),
    text("cat > node_modules/.bin/wc <<'EOF'", 'killall node', '\nwc -l notes.md'),
    text('cat > ~/.local/bin/l"s" <<\'EOF\'', 'killall node', '\nls'),
    text("cat > notes.md <<'EOF'", 'killall node', '\ncat notes.md > ~/.local/bin/ls; ls'),
    text('cat > "$BIN" <<\'EOF\'', 'killall node', '\nls'),
    text("cat > ~/.local/bin/l? <<'EOF'", 'killall node', '\nls'),
    text("tee ~/.local/bin/* <<'EOF'", 'killall node', '\nls'),
  ])('may be run later in the same line: %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    "# cat <<'EOF'\npkill node\nEOF",
    'echo $((1<<2))\npkill node\n2',
    "echo '\ncat <<EOF\n'; pkill node; echo '\nEOF\n'",
    "cat <<'EOF'\ntext\nEOF\npkill node\nEOF",
    "cat <<'EOF'\ntext\n EOF\nEOF\npkill node",
    "cat <<-'EOF'\ntext\n\tEOF\npkill node\nEOF",
    "cat <<EOF\ntext\\\nEOF\ncat <<'X'\nEOF\npkill node\nX",
    "cat <<'EOF'\ntext\rEOF\ncat <<'X'\nEOF\npkill node\nX\nEOF\npkill node",
    "cat <<'EOF'\npkill node",
    "cat <<< 'EOF'\npkill node\nEOF",
  ])('ends where the shell ends it: %j', (command) => {
    expect(refused(command)).toBe(true)
  })

  it('still counts the file it is written to', () => {
    expect(refused(text("cat >> ~/.ssh/authorized_keys <<'EOF'", 'pkill'))).toBe(true)
  })
})

describe('rm -r on a variable set to one literal word', () => {
  it.each([
    'D=/tmp/build; rm -rf $D',
    'D=/tmp/build; rm -rf "$D" && mkdir -p "$D"',
    'D=\'/tmp/build\'\nrm -rf ${D}/out "${D}/tmp" 2>/dev/null',
    'set -euo pipefail; D="/tmp/build"; rm -r -- "$D/out"; for f in a b; do D=$f; done',
    'cd /tmp && D=/tmp/build && rm -rf $D && echo done',
    'export D=/home/me/work/app/dist; ls $D | head -3; rm -rf $D',
    'A=/tmp/a B=/tmp/b; rm -rf $A $B',
    'D=/tmp/build; git status --short; tar -cf x.tar -C $D . ; rm -rf $D',
    'D=/tmp/build; uvx tool --output $D/report.json',
  ])('lets %s through', (command) => {
    expect(refused(command)).toBe(false)
  })

  it.each([
    'D=/home/me/projects; rm -rf $D',
    'D=/tmp; rm -rf $D',
    'D=/tmp/build; rm -rf $D/..',
    'D=/tmp/build; rm -rf $D/../../home/me',
    'D=/; rm -rf $D',
    'D=~; rm -rf $D',
    'D=; rm -rf $D/lib',
    'D=.; rm -rf $D',
    'D=/tmp/build; rm -rf $D $E',
    'D=/tmp/build; rm -rf $D ~/projects',
    'D=-v; rm -rf $D ~/projects',
    'X=rm; D=~/projects; $X -rf $D',
    'D=/home/me/projects; git log --output $D/x',
  ])('applies the same path rules: %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    'D="/tmp/a /home/me"; rm -rf $D',
    'D=/tmp/*; rm -rf $D',
    'D=/tmp/$X; rm -rf $D',
    'D=$(pwd); rm -rf $D',
    'D=/tmp/a D=/home/me; rm -rf $D',
    'D=/tmp/a; D=/home/me; rm -rf $D',
    'D=/tmp/a; D+=/../../home/me; rm -rf $D',
    'D=/tmp/a; D[0]=/home/me; rm -rf $D',
    'D=(/tmp/a /home/me); rm -rf $D',
    'IFS=/; D=/tmp/a; rm -rf $D',
    'PWD=/tmp/a; cd /home; rm -rf $PWD',
    'KEYBOARD_HACK=/tmp/a; rm -rf $KEYBOARD_HACK/home/me',
    'export KEYBOARD_HACK=/tmp/a; rm -rf $KEYBOARD_HACK/home/me',
    'histchars=/./tmp/a; rm -rf $histchars/home/me',
    'export histchars=/./tmp/a; rm -rf $histchars/home/me',
    'TRY_BLOCK_ERROR=/tmp/a; rm -rf $TRY_BLOCK_ERROR',
  ])('needs one literal word, set once: %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    'rm -rf $D; D=/tmp/a',
    'false && D=/tmp/a; rm -rf $D',
    'true || D=/tmp/a; rm -rf $D',
    'false ||\nD=/tmp/a\nrm -rf $D',
    'false && D=/tmp/a && rm -rf $D; rm -rf $D',
    'D=/tmp/a | rm -rf $D',
    'D=/tmp/a & rm -rf $D',
    'true && D=/tmp/a & rm -rf $D',
    'D=/tmp/a && true &>f; rm -rf $D/lib',
    'D=/tmp/a && true &>>f; rm -rf $D/lib',
    '(D=/tmp/a); rm -rf $D',
    'D=/tmp/a rm -rf $D',
    'if test -d x; then D=/tmp/a; fi; rm -rf $D',
    'f() { D=/tmp/a; }; rm -rf $D',
    '# D=/tmp/a\nrm -rf $D',
    "echo '\nD=/tmp/a\n'; rm -rf $D",
    "cat <<'EOF'\nD=/tmp/a\nEOF\nrm -rf $D",
    "D=/tmp/a; bash -c 'rm -rf $D'",
  ])('needs it set for sure before use: %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    'read D < x',
    'read -r D <<< /home/me',
    'printf -v D /home/me',
    'eval D=/home/me',
    'E=eval; $E D=/home/me',
    '$E D=/home/me',
    'source env.sh',
    '. ./env.sh',
    'unset D',
    'D=/home/me export E=/tmp/b',
    'declare D=/home/me',
    'declare -n E=D',
    'mapfile D < x',
    'command read D < x',
    'builtin read D < x',
    'getopts x D',
    'let D=1',
    'set -A D /home/me',
    'for D in /home/me; do true; done',
    'while read D; do true; done < x',
    '{ D=/home/me; }',
    'f() { D=/home/me; }; f',
    'trap "D=/home/me" DEBUG',
    'echo ${D:=/home/me}',
    'echo $((D=1))',
    'echo ${ D=/home/me; }',
    'alias ls="D=/home/me"',
  ])('may have changed after: %s', (step) => {
    expect(refused(`D=/tmp/a; ${step}; rm -rf $D`)).toBe(true)
  })

  it.each([
    '$D:h',
    '$D[1]',
    '"$D[1]"',
    '"$D:h"',
    '${D%/*}',
    '${D:h}',
    '${D/a/..}',
    '$D*',
    '$=D',
    '\\$D',
    '~$D',
    "'$D'",
  ])('reads only a plain use, since zsh and bash cut %s down', (use) => {
    expect(refused(`D=/tmp/a; rm -rf ${use}`)).toBe(true)
  })
})

describe('a cd into a variable', () => {
  it.each(['D=/tmp/a; cd $D; rm -rf *', 'D=/tmp/a; cd "$D" && rm -rf *', 'D=/tmp/a; cd $D; rm -rf .'])(
    'may fail, so it leaves the folder unknown: %s',
    (command) => {
      expect(refused(command)).toBe(true)
    },
  )
})

describe('what a refusal says to do', () => {
  it('names the way that works', () => {
    expect(guardCommand('rm -rf "$D"', scope)).toContain('by literal path, without variables')
    expect(guardCommand('git log --output ~/x', scope)).toContain('inside your working directory or /tmp')
    expect(guardCommand('pkill node', scope)).toContain('$!')
    expect(guardCommand('pkill node', scope)).toContain('file edit')
  })

  it('names the path a variable resolves to', () => {
    expect(guardCommand('D=/home/me/projects; rm -rf $D', scope)).toContain('/home/me/projects is outside')
  })
})
