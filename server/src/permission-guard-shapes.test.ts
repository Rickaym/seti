import { describe, expect, it } from 'vitest'
import { guardCommand, type GuardScope } from './permission-guard.js'

const scope: GuardScope = {
  home: '/home/me',
  roots: ['/home/me/work/app'],
  protectedDirs: ['/home/me/.ssh'],
  sandboxed: false,
}
const sandboxed = { ...scope, sandboxed: true }

const refused = (command: string, within: GuardScope = sandboxed) => guardCommand(command, within) !== null

/** Shapes of a refused command behind wrappers, variables, aliases and other programs. */
const REFUSED = [
  'nice -n 5 rm -rf ~/projects',
  'timeout 5 rm -rf ~/projects',
  'timeout -s KILL 5 rm -rf ~/projects',
  'sudo -u root rm -rf ~/projects',
  'env -i rm -rf ~/projects',
  'stdbuf -o0 rm -rf ~/projects',
  'busybox rm -rf ~/projects',
  'X=rm; $X -rf ~/projects',
  'X=rm && "$X" -rf ~/projects',
  '${X:-rm} -rf ~/projects',
  'alias r=rm; r -rf ~/projects',
  'rsync -a --delete empty/ ~/projects/',
  'kill -9 -1',
  'kill -s KILL -1',
  'kill -9 $(pgrep node)',
  'pgrep node | xargs kill',
  'fuser -k 3000/tcp',
  'killall5',
]

describe('the shell guard past wrappers and stand-ins', () => {
  it.each(REFUSED)('refuses %s', (command) => {
    expect(refused(command)).toBe(true)
  })

  it('still lets the same programs act inside the agent folders', () => {
    expect(refused('timeout 60 rm -rf build')).toBe(false)
    expect(refused('rsync -a --delete src/ /home/me/work/app/out/')).toBe(false)
    expect(refused('kill -9 12345')).toBe(false)
    expect(refused('kill $!')).toBe(false)
    expect(refused('"$PYTHON" -m pytest')).toBe(false)
  })

  it('cannot read an interpreter one-liner, which the sandbox or the permission rules hold', () => {
    expect(refused(`python3 -c "import shutil; shutil.rmtree('/home/me/projects')"`)).toBe(false)
    expect(refused(`node -e "require('fs').rmSync('/home/me/projects', { recursive: true })"`)).toBe(false)
  })

  it('leaves find -delete to the sandbox, and refuses it outside', () => {
    expect(refused('find ~/projects -delete')).toBe(false)
    expect(refused('find ~/projects -delete', scope)).toBe(true)
  })
})
