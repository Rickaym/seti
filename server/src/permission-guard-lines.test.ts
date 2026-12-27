import { describe, expect, it } from 'vitest'
import { guardCommand, type GuardScope } from './permission-guard.js'

const scope: GuardScope = {
  home: '/home/me',
  roots: ['/home/me/work/app'],
  protectedDirs: ['/home/me/.ssh'],
  sandboxed: false,
}

const refused = (command: string) => guardCommand(command, scope) !== null
const OUTSIDE = 'rm -rf /home/me/projects'

describe('comments', () => {
  it.each([
    `# don't keep the old build\n${OUTSIDE}`,
    `ls # it's here\n${OUTSIDE}`,
    `ls;# it's here\n${OUTSIDE}`,
    `# say "hi\n${OUTSIDE}`,
    `(ls # it's here\n${OUTSIDE})`,
    `x=$(ls # it's here\n${OUTSIDE})`,
    `cat <<'EOF' # it's text\nit's\nEOF\nls # it's here\n${OUTSIDE}`,
    `# cat <<'EOF'\n${OUTSIDE}\nEOF`,
    `[[ -d dist ]] # it's built\n${OUTSIDE}`,
    "# don't\ncp key ~/.ssh/config",
    `cd /tmp/x &&\n# it's clean\n${OUTSIDE}`,
  ])('hide nothing on the next line: %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    `echo a#b; ${OUTSIDE}`,
    `echo $#; ${OUTSIDE}`,
    `echo \${x#y} \${x/ #/_}; ${OUTSIDE}`,
    `echo "\${x:-"a #b"}"; ${OUTSIDE}`,
    `echo $(( 1 + #a )); ${OUTSIDE}`,
    `echo $[ #a ]; ${OUTSIDE}`,
    `echo a\\ #b; ${OUTSIDE}`,
    `echo ''#b; ${OUTSIDE}`,
    `echo '#' "a #b"; ${OUTSIDE}`,
    `[[ x =~ (a| #b) ]]; ${OUTSIDE}`,
    `echo (a| #b); ${OUTSIDE}`,
    `echo $(ls)#b; ${OUTSIDE}`,
    `echo \`ls #b\`; ${OUTSIDE}`,
    `echo a\u00a0#b; ${OUTSIDE}`,
    `histchars='!^%'; echo #b; ${OUTSIDE}`,
    `setopt no_interactive_comments; echo #b; ${OUTSIDE}`,
    `echo "$(case x in x) echo "b #c";; esac)"; ${OUTSIDE}`,
  ])('are not every #: %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    "# don't keep the old build\nrm -rf dist",
    `ls # not ${OUTSIDE}`,
    `ls # ; ${OUTSIDE}`,
    "echo '# it is' # it's\nls",
  ])('are not commands: %s', (command) => {
    expect(refused(command)).toBe(false)
  })
})

describe('a cd that may fail', () => {
  it.each([
    'cd /tmp/x; rm -rf *',
    'cd /tmp/x\nrm -rf ./*',
    'cd /tmp/x; rm -rf .',
    'cd /tmp/x && ls; rm -rf *',
    'cd /tmp/x || true; rm -rf *',
    'cd /tmp/x || echo no; rm -rf *; exit',
    '(cd /tmp/x && ls); rm -rf *',
    '(cd /tmp/x; rm -rf *)',
    'cd /tmp/x; rm -rf {*,.git}',
    'cd /tmp/x; rsync -a --delete src/ .',
    'if ls y; then mkdir /tmp/x; cd /tmp/x; fi; ls; cd /tmp/y; rm -rf *',
    'ls y && mkdir /tmp/x && cd /tmp/x; rm -rf *',
    'set -e; ls && cd /tmp/x; rm -rf *',
    'cd /tmp/x &&\n# then\nls; rm -rf *',
  ])('leaves the line where it was: %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    'cd /tmp/x && rm -rf *',
    'cd /tmp/x && ls && rm -rf ./*',
    'cd /tmp/x &&\n# then\nrm -rf *',
    '(cd /tmp/x && rm -rf *)',
    'cd /tmp/x || exit 1; rm -rf *',
    'cd /tmp/x || { echo no; exit 1; }; rm -rf *',
    'set -euo pipefail\ncd /tmp/x\nrm -rf *',
    'mkdir -p /tmp/x; cd /tmp/x; rm -rf *',
    'mkdir -p /tmp/x && cd /tmp/x; rm -rf *',
    'cd /tmp/x; rsync -a --delete . /tmp/y',
    'cd /tmp/x; rm -rf build ../y/dist',
    'cd /tmp/x; T=bin/tool; $T fmt -recursive .',
  ])('is no reason to refuse %s', (command) => {
    expect(refused(command)).toBe(false)
  })
})

describe('where a cd goes', () => {
  it.each([
    'cd -- /home/me/projects && rm -rf build',
    'cd /tmp && cd -P /home/me/projects && rm -rf build',
    'cd /tmp && cd -L -- /home/me/projects && rm -rf build',
    'cd /home/me/projects && cd /tmp && cd - && rm -rf build',
    'cd /tmp && cd -P && rm -rf build',
    'cd ~me/projects && rm -rf build',
    'cd /home/me/projects; cd /tmp; cd /home/me/projects; rm -rf build',
    'cd /home/me/projects; echo $(cd /tmp; ls); rm -rf build',
    'cd /tmp && cd -- ~/.ssh && cp key config',
    'cd ~/.ssh && cd /tmp && cd - && cp key config',
  ])('is followed: %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    'cd -- /tmp/x && rm -rf build',
    'cd /tmp/x && cd /home/me/projects && cd - && rm -rf build',
    'cd /tmp && echo $(cd /home/me/projects; ls); rm -rf build',
  ])('is no reason to refuse %s', (command) => {
    expect(refused(command)).toBe(false)
  })
})

describe('paths in braces and home folders of a user', () => {
  it.each([
    'rm -rf {/home/me/projects,/tmp/a}',
    'rm -rf /tmp/{a,../home/me/projects}',
    'rm -rf /tmp/{a,{b,../home/me/projects}}',
    'rm -rf {/home/me/projects,/tmp/{1..3}}',
    'rm -rf /tmp/{a*,../home/me/projects}',
    'rm -rf {~/projects,/tmp/a}',
    `rm -rf /tmp/${'{a,b}'.repeat(20)}`,
    'rm -rf ~me/projects',
    'rm -rf ~other/projects',
    'rm -rf ~+/x',
    'git log --output ~me/projects/log',
    'cp key ~me/.ssh/config',
  ])('refuses %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it.each([
    'rm -rf {dist,build}',
    'rm -rf /tmp/{a,b}/{c,d}',
    'rm -rf /tmp/x{1..5}',
    'rm -rf ~me/work/app/dist',
    'rm -rf notes~',
  ])('allows %s', (command) => {
    expect(refused(command)).toBe(false)
  })
})
