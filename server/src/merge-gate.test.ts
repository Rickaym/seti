import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DEFAULT_PROFILE_ID, type EgressWrite, type RuntimeEvent, type Task, type ToolCall } from '@seti/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { userRuleAllows } from './ask-rule-held.js'
import { decideRuledCall } from './codex-decide.js'
import { sql, tasks } from './db.js'
import { coveringCall, followCallGrants, grantCall } from './egress-grants.js'
import { decideEgressWrite } from './egress-write-check.js'
import { classifyGitHub, settleWithBody } from './egress-writes.js'
import { launchPlan, type LaunchPlan } from './launch-plan.js'
import { mergeHoldOn, noteMergeHold } from './merge-hold.js'
import { answerPermission } from './permission-rules.js'
import { HELD_MERGE } from './policy/held-merge.js'
import { pushCall } from './push-asks.js'
import { githubTokens } from './secrets.js'
import { permissionSettings } from './session-options.js'
import { codexSettings } from './store/codex-settings.js'
import { permissionRequests, permissionRules } from './store/permissions.js'
import { sandboxPolicy } from './store/sandbox.js'
import { trackToolCalls } from './tool-calls.js'

/** What the host's gh answers, by a piece of its arguments; anything else is not found. */
const github = vi.hoisted(() => ({
  state: 'CLEAN',
  answers: [
    ['user/orgs', 'my-org\n'],
    ['id=PR_gate', 'my-org/gate 12'],
    ['branches/release --jq .protected', 'true\n'],
    ['.default_branch', 'main\n'],
  ] as [string, string][],
}))

vi.mock('./github.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  viewerLogin: async () => Promise.resolve('me'),
  gh: async (args: string[]) => {
    const line = args.join(' ')
    if (line.includes('mergeStateStatus')) {
      return github.state === 'fail' ? Promise.reject(new Error('gh pr failed')) : Promise.resolve(`${github.state}\n`)
    }
    const answer = github.answers.find(([match]) => line.includes(match))?.[1]
    return answer === undefined ? Promise.reject(new Error('HTTP 404: Not Found')) : Promise.resolve(answer)
  },
}))

const cwd = mkdtempSync(path.join(tmpdir(), 'seti-merge-gate-'))
// eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like git.ts
execFileSync('git', ['-C', cwd, 'init', '-q', '-b', 'main'])
// eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like git.ts
execFileSync('git', ['-C', cwd, 'remote', 'add', 'origin', 'https://github.com/my-org/gate.git'])

async function agent(id: string, runtime: Task['runtime']): Promise<Task> {
  const pr_urls = ['https://github.com/my-org/gate/pull/12']
  await tasks.insert({ id, title: 'Gate', repo_id: null, cwd, worktree: false, pr_urls })
  await sql`UPDATE task SET runtime = ${runtime} WHERE id = ${id}`
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('the task was not stored')
  }
  return task
}

const task = await agent('merge-gate', 'claude')
const codex = await agent('merge-gate-codex', 'codex')
const signal = new AbortController().signal

const pending = async () => permissionRequests.pending(task.id)
async function opened() {
  await vi.waitFor(async () => {
    expect(await pending()).toHaveLength(1)
  })
  const [request] = await pending()
  if (request === undefined) {
    throw new Error('no request')
  }
  return request
}

/** A request as the agent's proxy reads it off the wire, decided as the proxy would ask Seti. */
function wire(host: string, method: string, url: string, body: Buffer | null = null): EgressWrite {
  const classified = classifyGitHub(host, method, url)
  if (classified.read) {
    throw new Error(`${method} ${host}${url} read as a read`)
  }
  const write = classified.need === null ? classified.write : settleWithBody(classified.write, classified.need, body)
  if (write === null) {
    throw new Error(`${method} ${host}${url} read as a read once its body was read`)
  }
  return write
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value))
const pkt = (line: string) => `${(line.length + 4).toString(16).padStart(4, '0')}${line}`
const receivePack = (ref: string) => {
  const command = pkt(`${'a'.repeat(40)} ${'b'.repeat(40)} refs/heads/${ref}\0 report-status\n`)
  return Buffer.from(`${command}0000PACK`)
}
const graphql = (query: string, input: Record<string, unknown> = {}) =>
  wire('api.github.com', 'POST', '/graphql', json({ query, variables: { input } }))
const MERGE =
  'mutation PullRequestMerge($input: MergePullRequestInput!) { mergePullRequest(input: $input) { clientMutationId } }'
const AUTO =
  'mutation A($input: EnablePullRequestAutoMergeInput!) { enablePullRequestAutoMerge(input: $input) { clientMutationId } }'
const QUEUE = 'mutation Q($input: EnqueuePullRequestInput!) { enqueuePullRequest(input: $input) { clientMutationId } }'
const SPREAD =
  'mutation { ...M } fragment M on Mutation { mergePullRequest(input: {pullRequestId: "PR_gate"}) { clientMutationId } }'
const REST_MERGE = '/repos/my-org/gate/pulls/12/merge'

/** Every way a request that merges reaches GitHub through the proxy, and the card it gets. */
const PATHS: [string, () => EgressWrite, string][] = [
  [
    'gh pr merge --squash',
    () => graphql(MERGE, { pullRequestId: 'PR_gate', mergeMethod: 'SQUASH' }),
    'Merge my-org/gate#12 by squash',
  ],
  [
    'gh pr merge --rebase',
    () => graphql(MERGE, { pullRequestId: 'PR_gate', mergeMethod: 'REBASE' }),
    'Merge my-org/gate#12 by rebase',
  ],
  [
    'gh pr merge --merge',
    () => graphql(MERGE, { pullRequestId: 'PR_gate', mergeMethod: 'MERGE' }),
    'Merge my-org/gate#12 by merge commit',
  ],
  [
    'gh pr merge --auto',
    () => graphql(AUTO, { pullRequestId: 'PR_gate', mergeMethod: 'SQUASH' }),
    'Merge my-org/gate#12 by squash, once its checks pass, with any commits pushed to it until then',
  ],
  [
    'gh pr merge --auto into a merge queue',
    () => graphql(QUEUE, { pullRequestId: 'PR_gate' }),
    'Merge my-org/gate#12 by merge commit, once its checks pass, with any commits pushed to it until then',
  ],
  [
    'gh api to the REST merge endpoint, curl, a sandboxed MCP server',
    () => wire('api.github.com', 'PUT', REST_MERGE, json({ merge_method: 'squash' })),
    'Merge my-org/gate#12 by squash',
  ],
  ['gh api graphql through a fragment', () => graphql(SPREAD), 'Merge my-org/gate#12 by merge commit'],
  [
    'a branch merged into another through the API',
    () => wire('api.github.com', 'POST', '/repos/my-org/gate/merges'),
    'Merge one branch into another in my-org/gate',
  ],
  [
    'the default branch moved through the API',
    () => wire('api.github.com', 'PATCH', '/repos/my-org/gate/git/refs/heads/main'),
    'Move branch main in my-org/gate',
  ],
  [
    'refs moved through GraphQL',
    () => graphql('mutation { updateRefs(input: {}) { clientMutationId } }'),
    'Update refs on GitHub',
  ],
  [
    'git push to the default branch',
    () => wire('github.com', 'POST', '/my-org/gate.git/git-receive-pack', receivePack('main')),
    'Push main to my-org/gate',
  ],
  [
    'git push to a protected branch',
    () => wire('github.com', 'POST', '/my-org/gate.git/git-receive-pack', receivePack('release')),
    'Push release to my-org/gate',
  ],
  [
    'git push whose refs Seti cannot read',
    () => wire('github.com', 'POST', '/my-org/gate.git/git-receive-pack', Buffer.from('PACK')),
    'Push to my-org/gate, to branches Seti could not read, and it may delete them',
  ],
  [
    'a GraphQL write Seti cannot read',
    () => wire('api.github.com', 'POST', '/graphql', null),
    'Write to GitHub through GraphQL that Seti could not read',
  ],
]

const started = (callId: string, command: string, thread = ''): RuntimeEvent => ({
  v: 1,
  thread,
  type: 'tool.started',
  call: { callId, kind: 'shell', name: 'Bash', input: { command }, shell: { action: 'run', command } },
})
const ended = (callId: string): RuntimeEvent => ({
  v: 1,
  thread: '',
  type: 'tool.ended',
  callId,
  status: 'ok',
  result: { text: '', images: 0 },
})

afterEach(async () => {
  for (const request of await pending()) {
    await answerPermission(task, request.id, { decision: 'deny' })
  }
  for (const id of [task.id, codex.id]) {
    for (const rule of await permissionRules.list(id)) {
      await permissionRules.remove(id, rule.id)
    }
  }
  trackToolCalls(task.id, [{ v: 1, thread: '', type: 'turn.ended' } as RuntimeEvent])
  followCallGrants(task.id, [{ v: 1, thread: '', type: 'turn.ended' } as RuntimeEvent])
  github.state = 'CLEAN'
})

describe('every way an agent merges a pull request reaches the GitHub write hold', () => {
  it.each(PATHS)('holds %s as a merge, which no GitHub(*) rule lets through', async (_path, write, text) => {
    await permissionRules.add(task.id, 'allow', 'GitHub(*)')
    const answer = decideEgressWrite(task.id, write())
    const request = await opened()
    expect(request.plain?.actions[0]?.text).toBe(text)
    expect(request.reason).toMatch(
      /^(Merges ask unless your rule allows them|Destructive changes ask, in Bypass too)\./,
    )
    expect(request.suggestions, 'a merge never offers Always').toEqual([])
    await answerPermission(task, request.id, { decision: 'deny' })
    await expect(answer).resolves.toMatchObject({ allow: false, status: 403 })
  })
})

describe("an agent's own gh pr merge, run on the built-in rule", () => {
  it('asks once, at the hold, with the PR, the method, whose PR it is and the command that sent it', async () => {
    const [mark] = await sql<{ last: number }[]>`SELECT coalesce(max(id), 0) AS last FROM audit_event`
    const last = mark?.last ?? 0
    const command = 'gh pr merge 12 --squash --delete-branch'
    trackToolCalls(task.id, [started('toolu_merge', command)])
    expect(await pushCall(task, { tool: 'Bash', id: 'toolu_merge', input: { command }, cwd }, signal)).toEqual({})
    expect(coveringCall(task.id, { kinds: ['merge'], repo: 'my-org/gate', pr: 12 }), 'no rule of the user').toBeNull()
    const answer = decideEgressWrite(task.id, graphql(MERGE, { pullRequestId: 'PR_gate', mergeMethod: 'SQUASH' }))
    const request = await opened()
    expect(request.plain?.actions[0]?.text).toBe('Merge my-org/gate#12 by squash')
    expect(request.plain?.note).not.toBeNull()
    expect(request.reason).toBe(
      `Merges ask unless your rule allows them. It is Gate's own PR. From Gate's own \`${command}\``,
    )
    await answerPermission(task, request.id, { decision: 'allow' })
    await expect(answer).resolves.toEqual({ allow: true })
    const removal = wire('api.github.com', 'DELETE', '/repos/my-org/gate/git/refs/heads/feat%2Fgate')
    expect(await decideEgressWrite(task.id, removal), "the PR's own branch goes without a second ask").toEqual({
      allow: true,
    })
    const audited = await sql<{ kind: string }[]>`SELECT kind FROM audit_event WHERE subject_id = ${task.id}
      AND id > ${last} ORDER BY id`
    expect(
      audited.map((row) => row.kind),
      'one decision of the user, recorded once',
    ).toEqual(['task.egress_write_held', 'task.permission_allowed', 'task.egress_write_allowed'])
  })

  it('calls out an admin merge, from the command or from rules GitHub says block it, and never makes it quick', async () => {
    const command = 'gh pr merge 12 --admin=true --squash'
    trackToolCalls(task.id, [started('toolu_admin', command)])
    await pushCall(task, { tool: 'Bash', id: 'toolu_admin', input: { command }, cwd }, signal)
    const asked = decideEgressWrite(task.id, graphql(MERGE, { pullRequestId: 'PR_gate', mergeMethod: 'SQUASH' }))
    const request = await opened()
    expect(request.plain?.actions[0]?.text).toBe('Merge my-org/gate#12 by squash, as admin past branch rules')
    expect(request.plain?.quick).toBe(false)
    await answerPermission(task, request.id, { decision: 'deny' })
    await asked
    for (const state of ['BLOCKED', 'UNKNOWN', 'fail']) {
      github.state = state
      const blocked = decideEgressWrite(
        task.id,
        wire('api.github.com', 'PUT', REST_MERGE, json({ merge_method: 'rebase' })),
      )
      expect((await opened()).plain?.actions[0]?.text, state).toBe(
        'Merge my-org/gate#12 by rebase, as admin past branch rules',
      )
      await answerPermission(task, (await opened()).id, { decision: 'deny' })
      await blocked
    }
  })

  it('holds a merge from a process the agent started, a background shell or a subagent, naming that process', async () => {
    grantCall(task.id, 'toolu_bg', { writes: [{ kind: 'merge', repo: 'my-org/gate', pr: 12 }], ruled: null })
    followCallGrants(task.id, [ended('toolu_bg')])
    const background = decideEgressWrite(task.id, wire('api.github.com', 'PUT', REST_MERGE, json({})))
    expect((await opened()).reason).toBe(
      "Merges ask unless your rule allows them. It is Gate's own PR. From a process Gate started",
    )
    await answerPermission(task, (await opened()).id, { decision: 'deny' })
    await background
    const command = 'gh pr merge https://github.com/my-org/gate/pull/12 --rebase'
    trackToolCalls(task.id, [started('toolu_sub', command, 'toolu_task')])
    await pushCall(task, { tool: 'Bash', id: 'toolu_sub', input: { command }, cwd }, signal)
    const sub = decideEgressWrite(task.id, graphql(MERGE, { pullRequestId: 'PR_gate', mergeMethod: 'REBASE' }))
    expect((await opened()).reason).toMatch(/From Gate's own `gh pr merge https:/)
    await answerPermission(task, (await opened()).id, { decision: 'deny' })
    await sub
  })
})

describe('who let a command run, which decides whether its merge passes the hold', () => {
  it("counts only the user's own rules and answers, never a built-in or a project's settings file", async () => {
    await codexSettings.set({ ...(await codexSettings.get()), evaluator_decides: true })
    const shell = (id: string, command: string): ToolCall => ({
      callId: id,
      kind: 'shell',
      name: 'Bash',
      input: { command, cwd },
      shell: { action: 'run', command },
    })
    expect(await decideRuledCall(codex.id, shell('c1', 'gh pr view 12'), signal)).toEqual({
      verdict: { allow: true },
      ruled: null,
    })
    mkdirSync(path.join(cwd, '.claude'), { recursive: true })
    const settings = path.join(cwd, '.claude', 'settings.json')
    writeFileSync(settings, JSON.stringify({ permissions: { allow: ['Bash(gh pr merge:*)'] } }))
    const merge = 'gh pr merge 12 --squash'
    expect(await decideRuledCall(codex.id, shell('c2', merge), signal)).toEqual({
      verdict: { allow: true },
      ruled: null,
    })
    expect(await userRuleAllows(task, 'Bash', { command: merge }, 't1'), "a project's file is not the user's").toBe(
      false,
    )
    writeFileSync(settings, '{}')
    await permissionRules.add(codex.id, 'allow', 'Bash(gh pr merge:*)')
    expect(await decideRuledCall(codex.id, shell('c3', merge), signal)).toEqual({
      verdict: { allow: true },
      ruled: 'rule',
    })
  })
})

/** A launch inside the sandbox, with or without the GitHub token. */
const inside = (token: boolean) => ({ sandbox: { github: token } }) as Pick<LaunchPlan, 'sandbox'>

describe('a merge the hold cannot show in full, under the built-in rule', () => {
  it('asks at the shell once, and that yes covers the merge at the hold; a no refuses it', async () => {
    const before = await sandboxPolicy.get()
    await sandboxPolicy.save({ ...before, enabled: true })
    await tasks.setSandbox(task.id, true)
    noteMergeHold(task.id, inside(true))
    try {
      const sandboxed = { ...task, sandbox: true }
      const command = 'gh pr merge 12 --squash --body-file notes.md'
      const hooked = pushCall(sandboxed, { tool: 'Bash', id: 'toolu_file', input: { command }, cwd }, signal)
      const request = await opened()
      expect(request.reason).toBe(
        'Merges ask here when it reads the commit body from a file, which the GitHub write hold cannot show',
      )
      await answerPermission(task, request.id, { decision: 'allow' })
      expect(await hooked).toEqual({})
      expect(coveringCall(task.id, { kinds: ['merge'], repo: 'my-org/gate', pr: 12 }, 'answered')).toBe('toolu_file')
      const other = 'gh pr merge 13 -R ghe.example.com/my-org/gate'
      const refused = pushCall(sandboxed, { tool: 'Bash', id: 'toolu_ghe', input: { command: other }, cwd }, signal)
      await answerPermission(task, (await opened()).id, { decision: 'deny', message: 'not that one' })
      expect(await refused).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
      const plain = 'gh pr merge 12 --squash'
      expect(
        await pushCall(sandboxed, { tool: 'Bash', id: 'toolu_plain', input: { command: plain }, cwd }, signal),
      ).toEqual({})
      expect(await permissionRequests.pending(task.id), 'a plain merge is left to the hold').toEqual([])
    } finally {
      await sandboxPolicy.save(before)
      await tasks.setSandbox(task.id, false)
      noteMergeHold(task.id, { sandbox: null })
    }
  })
})

describe('where the hold sees the merge', () => {
  it('drops the shell prompt only for a sandboxed process started with the GitHub token', async () => {
    noteMergeHold(task.id, { sandbox: null })
    expect(mergeHoldOn(task.id, true), 'started outside the sandbox').toBe(false)
    noteMergeHold(task.id, inside(false))
    expect(mergeHoldOn(task.id, true), 'started with no token').toBe(false)
    noteMergeHold(task.id, inside(true))
    expect(mergeHoldOn(task.id, true)).toBe(true)
    expect(mergeHoldOn(task.id, false), 'the sandbox turned off since').toBe(false)
    await sql`UPDATE task SET unsandboxed_proxy = TRUE WHERE id = ${task.id}`
    await githubTokens(DEFAULT_PROFILE_ID).setDefault('ghp_gate_token_value')
    try {
      const now = await tasks.get(task.id)
      if (now === undefined) {
        throw new Error('the task went away')
      }
      noteMergeHold(task.id, await launchPlan(now))
      expect(mergeHoldOn(task.id, false), 'outside the sandbox with Proxy on').toBe(false)
      expect((await permissionSettings(now)).allow).not.toContain(HELD_MERGE)
    } finally {
      await githubTokens(DEFAULT_PROFILE_ID).clearDefault()
      await sql`UPDATE task SET unsandboxed_proxy = FALSE WHERE id = ${task.id}`
      noteMergeHold(task.id, { sandbox: null })
    }
  })
})
