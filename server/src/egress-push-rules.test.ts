import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import type { EgressWrite, Task } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sql, tasks } from './db.js'
import { decideEgressWrite } from './egress-write-check.js'
import { classifyGitHub, settleWithBody } from './egress-writes.js'
import { answerPermission } from './permission-rules.js'
import { permissionRequests, permissionRules } from './store/permissions.js'

/** What the host's gh answers, by a piece of its arguments; anything else is not found. */
const ghAnswers = vi.hoisted((): [string, string][] => [
  ['user/orgs', 'my-org\n'],
  ['branches/shared', 'false\n'],
  ['--head shared', 'dana\n'],
  ['releases/tags/v1', '1\n'],
  [' --jq .default_branch', 'main\n'],
])

vi.mock('./github.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  viewerLogin: async () => Promise.resolve('me'),
  gh: async (args: string[]) => {
    const answer = ghAnswers.find(([match]) => args.join(' ').includes(match))?.[1]
    return answer === undefined ? Promise.reject(new Error('HTTP 404: Not Found')) : Promise.resolve(answer)
  },
}))

const ID = 'egress-push-rules'
await tasks.insert({
  id: ID,
  title: 'Pusher',
  repo_id: null,
  cwd: mkdtempSync(path.join(tmpdir(), 'seti-push-')),
  worktree: false,
  pr_urls: [],
})
const task = await tasks.get(ID)
if (task === undefined) {
  throw new Error('the task was not stored')
}
const agent: Task = task

const pkt = (line: string) => `${(line.length + 4).toString(16).padStart(4, '0')}${line}`
const update = (ref: string) => {
  const to = (ref.startsWith('delete ') ? '0' : 'b').repeat(40)
  const name = ref.replace('delete ', '')
  const full = name.startsWith('tag ') ? `refs/tags/${name.slice(4)}` : `refs/heads/${name}`
  return pkt(`${'a'.repeat(40)} ${to} ${full}\n`)
}
const pack = (refs: readonly string[]) => Buffer.from(`${refs.map(update).join('')}0000`)

/** A push as the agent's proxy reads it off the wire. */
function pushed(repo: string, body: Buffer | null, at = `/${repo}.git/git-receive-pack`): EgressWrite {
  const read = classifyGitHub('github.com', 'POST', at)
  if (read.read) {
    throw new Error('a push read as a read')
  }
  return (read.need === null ? read.write : settleWithBody(read.write, read.need, body)) ?? read.write
}

const plain = (count: number) => Array.from({ length: count }, (_, i) => `feat/${String(i)}`)
const signed = Buffer.from(`${pkt('push-cert\0 report-status\n')}${pkt('certificate version 0.1\n')}0000`)

const APP = 'my-org/app'
const PUSHES = {
  'a branch': () => pushed(APP, pack(['feat/x'])),
  main: () => pushed(APP, pack(['main'])),
  '51 branches': () => pushed(APP, pack(plain(51))),
  'a gzip body': () => pushed(APP, gzipSync(pack(['feat/x', 'delete main']))),
  'a signed push': () => pushed(APP, signed),
  'a body cut short': () => pushed(APP, pack(['feat/x', 'delete main']).subarray(0, 120)),
  'a path spelled oddly': () => pushed(APP, pack(['delete main']), `/my-org//app.git/git-receive-pack`),
  'a shared branch, then a released tag deleted': () => pushed(APP, pack(['delete shared', 'delete tag v1'])),
  '51 deletes': () => pushed(APP, pack(plain(51).map((ref) => `delete ${ref}`))),
  '700 branches and a shared one deleted': () => pushed(APP, pack([...plain(700), 'delete shared'])),
  'a branch outside': () => pushed('ext/x', pack(['feat/x'])),
  'main outside': () => pushed('ext/x', pack(['main'])),
  '51 branches outside': () => pushed('ext/x', pack(plain(51))),
  'a gzip body outside': () => pushed('ext/x', gzipSync(pack(['feat/x']))),
} as const

const pending = async () => permissionRequests.pending(ID)
type Rule = `${'allow' | 'ask' | 'deny'} ${string}`

/** Decides a push under the rules: allowed, refused by a Deny rule, or asked with these words. */
async function decided(push: keyof typeof PUSHES, bypass: boolean, rules: readonly Rule[]) {
  await sql`UPDATE task SET bypass_until = ${bypass ? new Date(Date.now() + 3_600_000).toISOString() : null}
    WHERE id = ${ID}`
  for (const rule of rules) {
    const [behavior = '', ...text] = rule.split(' ')
    await permissionRules.add(ID, behavior as 'allow' | 'ask' | 'deny', text.join(' '))
  }
  let settled = false
  const answer = decideEgressWrite(ID, PUSHES[push]()).finally(() => {
    settled = true
  })
  await vi.waitFor(async () => {
    expect(settled || (await pending()).length > 0).toBe(true)
  })
  const [request] = await pending()
  if (request === undefined) {
    const given = await answer
    return { verdict: given.allow ? 'allow' : 'deny', texts: [], reason: '', caution: null }
  }
  await answerPermission(agent, request.id, { decision: 'deny' })
  await answer
  const texts = (request.plain?.actions ?? []).map((action) => action.text)
  return { verdict: 'ask', texts, reason: request.reason ?? '', caution: request.caution }
}

afterEach(async () => {
  for (const rule of await permissionRules.list(ID)) {
    await permissionRules.remove(ID, rule.id)
  }
})

const DENY = 'deny GitHub(push)'
const ASK = 'ask GitHub(push)'
const MERGE = 'allow GitHub(merge)'
const PUSH = 'allow GitHub(push)'
const BRANCHES = 'allow GitHub(branch_delete)'
const TAGS = 'allow GitHub(tag_delete)'

describe('a push outside the user organisations', () => {
  it.each([
    ['a branch outside', true, [], 'ask'],
    ['a branch outside', false, ['allow PushTo(ext)'], 'allow'],
    ['main outside', false, [], 'ask'],
    ['main outside', true, [], 'ask'],
    ['main outside', false, ['allow PushTo(ext)'], 'ask'],
    ['main outside', true, ['allow PushTo(other)'], 'ask'],
    ['main outside', true, ['allow PushTo(ext)'], 'allow'],
    ['main outside', false, [MERGE, PUSH], 'allow'],
    ['main outside', true, [DENY], 'deny'],
    ['51 branches outside', false, [], 'ask'],
    ['51 branches outside', true, [], 'ask'],
    ['51 branches outside', true, ['allow PushTo(ext)'], 'allow'],
    ['51 branches outside', false, ['allow PushTo(ext)'], 'ask'],
    ['51 branches outside', true, [DENY], 'deny'],
    ['51 branches outside', true, [ASK, 'allow PushTo(ext)'], 'ask'],
    ['a gzip body outside', true, [], 'ask'],
    ['a gzip body outside', true, ['allow PushTo(ext)'], 'ask'],
  ] as const)('%s, Bypass %s, rules %j: %s', async (push, bypass, rules, verdict) => {
    expect((await decided(push, bypass, rules)).verdict).toBe(verdict)
  })

  it('says it is outside and asks for care', async () => {
    const { reason, caution } = await decided('main outside', true, [])
    expect(caution).toBe('outward')
    expect(reason).toMatch(/^Merges ask unless your rule allows them, and this one is outside your organisations\./)
  })
})

describe("a push under the user's rules, which match every kind of write in it", () => {
  const MERGING = ['main', '51 branches'] as const
  const UNREAD = ['a gzip body', 'a signed push', 'a body cut short', 'a path spelled oddly'] as const
  const ALL = [...MERGING, ...UNREAD, '51 deletes', 'a shared branch, then a released tag deleted'] as const

  it.each(ALL.flatMap((push) => [true, false].map((bypass) => [push, bypass] as const)))(
    'Deny and Ask on pushes hold %s, Bypass %s, whatever else is allowed',
    async (push, bypass) => {
      const allowed = [MERGE, BRANCHES, TAGS] as const
      expect((await decided(push, bypass, [DENY])).verdict).toBe('deny')
      expect((await decided(push, bypass, allowed)).verdict).toBe('deny')
      for (const rule of await permissionRules.list(ID)) {
        await permissionRules.remove(ID, rule.id)
      }
      const asked = await decided(push, bypass, [ASK, ...allowed])
      expect(asked.verdict).toBe('ask')
      expect(asked.reason).toMatch(/^Your Ask rule holds this: GitHub\(push\)/)
    },
  )

  it.each([
    ['a branch', true, [], 'allow'],
    ['a branch', false, [PUSH], 'allow'],
    ['main', true, [], 'allow'],
    ['main', false, [], 'ask'],
    ['main', false, [MERGE], 'ask'],
    ['main', false, [PUSH], 'ask'],
    ['main', false, [MERGE, PUSH], 'allow'],
    ['51 branches', true, [], 'allow'],
    ['51 branches', false, [MERGE], 'ask'],
    ['51 branches', false, [MERGE, PUSH], 'allow'],
    ['51 branches', false, [MERGE, 'allow GitHub(*)'], 'allow'],
    ['a gzip body', false, [MERGE, PUSH], 'ask'],
    ['a gzip body', false, [MERGE, PUSH, BRANCHES, TAGS], 'allow'],
    ['a shared branch, then a released tag deleted', true, ['deny GitHub(tag_delete)'], 'deny'],
    ['a shared branch, then a released tag deleted', true, ['deny GitHub(branch_delete)'], 'deny'],
    ['a shared branch, then a released tag deleted', true, [BRANCHES, PUSH, 'ask GitHub(tag_delete)'], 'ask'],
    ['a shared branch, then a released tag deleted', true, [BRANCHES, PUSH], 'ask'],
    ['a shared branch, then a released tag deleted', true, [BRANCHES, TAGS, PUSH], 'allow'],
    ['51 deletes', true, ['deny GitHub(tag_delete)'], 'deny'],
  ] as const)('%s, Bypass %s, rules %j: %s', async (push, bypass, rules, verdict) => {
    expect((await decided(push, bypass, rules)).verdict).toBe(verdict)
  })
})

describe('a push the proxy cannot read, which may delete a branch', () => {
  it.each(['a gzip body', 'a signed push', 'a body cut short', 'a path spelled oddly'] as const)(
    'asks about %s in Bypass too',
    async (push) => {
      const { verdict, texts, reason } = await decided(push, true, [])
      expect(verdict).toBe('ask')
      expect(texts).toEqual([`Push to ${APP}, to branches Seti could not read, and it may delete them`])
      expect(reason).toMatch(/^Destructive changes ask, in Bypass too/)
    },
  )

  it('finds the delete behind 700 updates, and lists every delete that needs care', async () => {
    const many = await decided('700 branches and a shared one deleted', true, [])
    expect(many.texts).toEqual([
      `Delete branch shared on ${APP}, with an open PR by dana`,
      `Push more than 50 branches and tags to ${APP}`,
    ])
    const two = await decided('a shared branch, then a released tag deleted', true, [])
    expect(two.texts).toEqual([
      `Delete branch shared on ${APP}, with an open PR by dana`,
      `Delete tag v1 on ${APP}, which a release uses`,
    ])
  })
})
