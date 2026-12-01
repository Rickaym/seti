import { describe, expect, it } from 'vitest'
import { plainCommand } from './plain-command.js'
import { plainSteps } from './plain-shell.js'
import { readOnly } from './read-only.js'
import type { PolicyContext } from './types.js'

const POLICY: PolicyContext = {
  mode: 'ask',
  rules: [],
  cwd: '/work/agent',
  dirs: ['/work/agent'],
  home: '/home/me',
  classifier: false,
}
const ctx = { cwd: '/work/agent', home: '/home/me', reads: (text: string) => readOnly(text, POLICY) }

describe('a word-leading ~/ reads as the home folder', () => {
  it('moves into a folder under home before a merge', () => {
    const steps = plainSteps('cd ~/work/web && gh pr merge 5 --squash', '/home/me')
    expect(steps?.[0]?.words).toEqual(['cd', '/home/me/work/web'])
    expect(plainCommand('cd ~/work/web && gh pr merge 5 --squash', ctx)?.map((write) => write.action)).toEqual([
      'pr merge',
    ])
  })

  it('reads ~/ after an operator or at the start of a later line', () => {
    expect(plainSteps('true;~/bin/x', '/home/me')?.[1]?.words).toEqual(['/home/me/bin/x'])
    expect(plainSteps('ls\n~/bin/x', '/home/me')?.[1]?.words).toEqual(['/home/me/bin/x'])
  })

  it('keeps a quoted ~ as written, as the shell does', () => {
    expect(plainSteps('ls \'~/x\' "~/y"', '/home/me')?.[0]?.words).toEqual(['ls', '~/x', '~/y'])
  })

  it.each([
    ['another user', 'cd ~root/x && gh pr merge 5'],
    ['the working folder', 'cd ~+/x && gh pr merge 5'],
    ['the previous folder', 'cd ~-/x && gh pr merge 5'],
    ['a bare tilde', 'cd ~ && gh pr merge 5'],
    ['a tilde inside a word', 'cd a~/x && gh pr merge 5'],
    ['a tilde after an equals sign', 'git -C=~/x push'],
    ['a tilde with a hidden mark', 'cd \u200B~/x && gh pr merge 5'],
  ])('shows %s as written', (_case, line) => {
    expect(plainCommand(line, ctx)).toBeNull()
  })

  it('shows a tilde as written when Seti does not know a plain home folder', () => {
    expect(plainSteps('cd ~/x && ls', null)).toBeNull()
    expect(plainSteps('cd ~/x && ls', '/home/my user')).toBeNull()
  })
})
