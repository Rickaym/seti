import { describe, expect, it } from 'vitest'
import { guardCommand, type GuardScope } from './permission-guard.js'

const scope: GuardScope = {
  home: '/home/me',
  roots: ['/home/me/work/app'],
  protectedDirs: ['/home/me/.ssh'],
  sandboxed: false,
}
const sandboxed = { ...scope, sandboxed: true }

const refused = (command: string, within: GuardScope = scope) => guardCommand(command, within) !== null

/** Commands the shell runs as a refused one, which the guard let through when it split on spaces. */
const HIDDEN: readonly [string, GuardScope][] = [
  ['r"m" -rf ~/projects', sandboxed],
  ["r'm' -rf ~/projects", sandboxed],
  ['\\rm -rf ~/projects', sandboxed],
  ['/bin/rm -rf ~/projects', sandboxed],
  ['"/bin/rm" -rf ~/projects', sandboxed],
  ['rm -r"f" ~/projects', sandboxed],
  ['rm -rf ~"/"', sandboxed],
  ['sudo r"m" -rf ~/projects', sandboxed],
  ['env r"m" -rf ~/projects', sandboxed],
  ['cd /home/me; r"m" -rf projects', sandboxed],
  ['echo x | xargs \\rm -rf', sandboxed],
  ['echo "`rm -rf ~/projects`"', sandboxed],
  ['x=$(r"m" -rf ~/projects)', sandboxed],
  ['for d in a; do r"m" -rf ~/projects; done', sandboxed],
  ['eval \'r"m" -rf ~/projects\'', sandboxed],
  ['bash -c "r\\"m\\" -rf ~/projects"', sandboxed],
  ['git cl"ean" -fd', sandboxed],
  ['git clean -"f"d', sandboxed],
  ['curl --out"put" ~/projects/x https://example.com', sandboxed],
  ['p"kill" node', sandboxed],
  ['\\pkill node', sandboxed],
  ['echo "$(pkill node)"', sandboxed],
  ['find . -exe"c" rm {} \\;', scope],
  ['find . -name x -de"lete"', scope],
  ['rg --p"re"=sh x', scope],
  ['gh pr view 1 --w"eb"', scope],
]

/** Quoted text that only looks like a command, which the guard refused when it split on spaces. */
const QUOTED_TEXT = [
  'echo "done; rm -rf ~/projects"',
  'git commit -m "docs: never run a && rm -rf ~"',
  'echo "x | rm -rf /"',
  'cat <<EOF\nrm -rf ~/projects\nEOF',
]

describe('the shell guard reads quotes as the shell does', () => {
  it.each(HIDDEN)('refuses %s', (command, within) => {
    expect(refused(command, within)).toBe(true)
  })

  it.each(QUOTED_TEXT)('lets quoted text through: %s', (command) => {
    expect(refused(command)).toBe(false)
  })

  it('still refuses a heredoc a shell runs, and a script in a shell -c', () => {
    expect(refused('bash <<EOF\nrm -rf ~/projects\nEOF')).toBe(true)
    expect(refused("sh -c 'rm -rf ~/projects'")).toBe(true)
  })

  it('reads a quoted path with spaces as one path', () => {
    expect(refused('rm -rf "/home/me/work/app/build dir"')).toBe(false)
    expect(refused('rm -rf "/home/me/other dir"')).toBe(true)
    expect(refused("cd '/home/me/work/app/sub dir' && rm -rf build")).toBe(false)
  })
})
