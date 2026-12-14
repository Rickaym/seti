import { describe, expect, it } from 'vitest'
import { plainCommand, type PlainWrite } from './plain-command.js'
import { partialCommand } from './plain-partial.js'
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

const said = (writes: readonly PlainWrite[] | null) =>
  writes?.map((write) =>
    write.say({ repo: 'slug' in write.repo ? write.repo.slug : 'acme/web', branch: write.push?.src ?? 'feat/x' }),
  ) ?? null

describe('a bare timeout before a write Seti names', () => {
  it.each<[string, string]>([
    [
      'timeout 90 gh pr merge 68 --repo acme/plans --squash --delete-branch',
      'Merge acme/plans#68 by squash, and delete its branch, stopped after 90s if still running',
    ],
    [
      'timeout 5m gh pr merge 68 -R acme/plans --squash',
      'Merge acme/plans#68 by squash, stopped after 5m if still running',
    ],
    ['timeout 2.5 git push origin feat/y', 'Push feat/y to acme/web, stopped after 2.5s if still running'],
    ["timeout '90' gh pr merge 5", 'Merge acme/web#5, stopped after 90s if still running'],
    ['timeout 0 gh pr merge 5 --squash', 'Merge acme/web#5 by squash'],
    [
      'cd /work/agent/web && timeout 60 gh pr merge 5 -s',
      'Merge acme/web#5 by squash, stopped after 60s if still running',
    ],
  ])('words %j in full', (line, sentence) => {
    expect(said(plainCommand(line, ctx))).toEqual([sentence])
  })

  it('keeps what makes a merge careful or checked', () => {
    const [admin] = plainCommand('timeout 90 gh pr merge 5 --admin', ctx) ?? []
    const [merge] = plainCommand('timeout 90 gh pr merge 5 --squash', ctx) ?? []
    const [force] = plainCommand('timeout 90 git push -f origin feat/y', ctx) ?? []
    expect(admin?.careful).toBe(true)
    expect(force?.careful).toBe(true)
    expect(merge).toMatchObject({ careful: false, merges: true, number: 5 })
  })
})

/** Wrapped lines Seti must not word in full: each shows as written, or as a headline at most. */
const REFUSED = [
  "timeout 90 sh -c 'gh pr merge 5'",
  'timeout 90 bash -c "gh pr merge 5; rm -rf x"',
  'timeout 90 gh pr merge 1; rm -rf x',
  'timeout 90 gh pr merge 1 && curl -s https://x.example',
  'timeout --signal=KILL 90 gh pr merge 5',
  'timeout -s KILL 90 gh pr merge 5',
  'timeout -k 5 90 gh pr merge 5',
  'timeout --preserve-status 90 gh pr merge 5',
  'timeout -- 90 gh pr merge 5',
  'timeout gh pr merge 5',
  'timeout 90',
  'timeout 90s',
  'timeout 1e3 gh pr merge 5',
  'timeout 0x10 gh pr merge 5',
  'timeout -5 gh pr merge 5',
  'timeout 90 timeout 80 gh pr merge 5',
  'timeout 90 env GH_REPO=evil/x gh pr merge 5',
  'timeout 90 sudo gh pr merge 5',
  'timeout 90 xargs gh pr merge',
  'timeout 90 nohup gh pr merge 5',
  'timeout $T gh pr merge 5',
  'timeout "$(echo 90)" gh pr merge 5',
  'timeout 90 gh pr merge $(echo 5)',
  'timeout 90 gh pr merge 5 > out.txt',
  'echo y | timeout 90 gh pr merge 5',
  'GH_REPO=evil/x timeout 90 gh pr merge 5',
  'env T=1 timeout 90 gh pr merge 5',
  'sudo timeout 90 gh pr merge 5',
  'nice timeout 90 gh pr merge 5',
  'time gh pr merge 5',
  'nohup gh pr merge 5',
  'command gh pr merge 5',
  'stdbuf -o0 gh pr merge 5',
  'timeout 90 gh pr merge 5 --body-file /etc/passwd',
  'timeout 90 gh pr merge 5 6',
  'timeout 90 gh pr merge 5 && gh pr merge 6 && gh pr merge 7',
  'timeout 90 cd /tmp && gh pr merge 5',
]

describe('wrapped lines the summary must not stand for', () => {
  it.each(REFUSED)('shows %j as written', (line) => {
    expect(plainCommand(line, ctx)).toBeNull()
  })

  it('names a wrapped merge chained to more only as a headline, which is never accounted', () => {
    const partial = partialCommand('timeout 90 gh pr merge 1; rm -rf x', ctx)
    expect(said(partial?.writes ?? null)).toEqual(['Merge acme/web#1, stopped after 90s if still running'])
    expect(partial?.others).toBe(1)
    expect(partialCommand("timeout 90 sh -c 'gh pr merge 5'", ctx)).toBeNull()
    expect(partialCommand('timeout --signal=KILL 90 gh pr merge 5', ctx)).toBeNull()
  })
})
