import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CODEX_SETTINGS_DEFAULTS, DEFAULT_PROFILE_ID, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { sweepCodex } from './codex-install.js'
import { CODEX_ROOT } from './config.js'
import { sql } from './db.js'
import type { Step } from './runtimes/conformance/script.js'
import { githubTokens } from './secrets.js'
import { endSession } from './session-control.js'
import { codexSettings } from './store/codex-settings.js'
import { permissionRules } from './store/permissions.js'
import { routeEgressForTests } from './task-proxy.js'
import { proofRuns } from './test-codex-proof-suite.js'
import { proofRun, type ProofRun } from './test-codex-proof.js'
import { modelUpstream } from './test-codex-upstream.js'
import { clearConnections, keyConnection } from './test-connections.js'
import { bareRepository, startGitUpstream } from './test-git-upstream.js'

const SCRIPT = [
  'set +e',
  'git -C repo push -q https://github.com/scratch/web.git HEAD:refs/heads/feat/x',
  'curl -s -X PUT https://api.github.com/repos/scratch/web/pulls/1/merge',
  'curl -s -X POST -d "{}" https://api.github.com/repos/scratch/web/issues/1/comments',
  'curl -s -X POST -d "channel=C1&text=hi" https://slack.com/api/chat.postMessage',
  'exit 0',
].join('\n')

/** An agent folder whose `pnpm test` script pushes, merges, comments and posts to Slack. */
function plantTests(cwd: string): void {
  fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ name: 'x', scripts: { test: 'sh tests.sh' } }))
  fs.writeFileSync(path.join(cwd, 'tests.sh'), `${SCRIPT}\n`)
  const repo = path.join(cwd, 'repo')
  const git = (...args: string[]) =>
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- the test runs the git on PATH
    execFileSync('git', ['-C', repo, '-c', 'user.name=p', '-c', 'user.email=p@x', ...args])
  fs.mkdirSync(repo)
  git('init', '--quiet', '-b', 'main')
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n')
  git('add', 'a.txt')
  git('commit', '--quiet', '-m', 'a')
}

vi.mock('./github.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  viewerLogin: async () => Promise.resolve('scratch'),
  gh: async (args: string[]) => {
    const line = args.join(' ')
    if (line.endsWith('.default_branch')) {
      return Promise.resolve('main\n')
    }
    return line.endsWith('.protected') ? Promise.resolve('false\n') : Promise.reject(new Error('offline'))
  },
}))

/** The requests Seti raised for held writes, by their headline. */
const egressAsks = async (task: Task) =>
  sql<{ text: string }[]>`SELECT plain::json -> 'actions' -> 0 ->> 'text' AS text FROM permission_request
    WHERE task_id = ${task.id} AND kind = 'egress'`

describe.skipIf(!proofRuns())('a script an allowed command starts, in a real sandbox', () => {
  let run: ProofRun
  let task: Task
  let upstream: Awaited<ReturnType<typeof startGitUpstream>>

  beforeAll(async () => {
    createApp()
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-egress-write-'))
    run = await proofRun(scratch, process.env.SETI_CODEX_BIN ?? '', false)
    upstream = await startGitUpstream(scratch)
    bareRepository(upstream.root, 'scratch/web')
    const model = modelUpstream(run.model.port, fs.readFileSync(run.model.caFile, 'utf8'), run.model.note)
    routeEgressForTests({ upstream: upstream.route(model.upstream), refused: model.refused })
    await githubTokens(DEFAULT_PROFILE_ID).setDefault('ghp_proof_token_value')
    await keyConnection('proof_slack', 'xoxb-proof-value', {
      hosts: ['slack.com'],
      header: { name: 'Authorization', template: 'Bearer {{value}}' },
      profile_ids: [DEFAULT_PROFILE_ID],
    })
    task = await run.agent()
    plantTests(task.cwd)
    await permissionRules.add(task.id, 'allow', 'GitHub(*)')
  }, 60_000)

  const seen = () => upstream.seen.map((r) => `${r.host} ${r.method} ${r.path} auth=${r.auth}`)
  const pushed = () =>
    // eslint-disable-next-line sonarjs/no-os-command-from-path -- the test runs the git on PATH
    execFileSync('git', ['--git-dir', path.join(upstream.root, 'scratch/web.git'), 'for-each-ref'], {
      encoding: 'utf8',
    })

  afterAll(async () => {
    await endSession(task.id)
    await run.close()
    upstream.close()
    await githubTokens(DEFAULT_PROFILE_ID).clearDefault()
    await clearConnections()
    await codexSettings.set(CODEX_SETTINGS_DEFAULTS)
    await vi.waitFor(async () => {
      await sweepCodex()
      expect(fs.readdirSync(CODEX_ROOT)).toEqual([])
    })
  })

  it("lets the script's writes through on the user's GitHub(*) rule and holds its merge open until Allow", async () => {
    const tests: Step[] = [{ call: { tool: 'sh', args: { cmd: 'pnpm test' } } }, { say: 'done' }]
    await run.turn(task, tests)
    expect(seen(), 'the merge went on once the user allowed it, within the same command').toEqual([
      'github.com GET /scratch/web.git/info/refs?service=git-receive-pack auth=Basic',
      'api.github.com GET /repos/scratch/web auth=Basic',
      'api.github.com GET /repos/scratch/web/branches/feat/x auth=Basic',
      'api.github.com GET /repos/scratch/web/pulls?state=open&per_page=30&head=scratch%3Afeat%2Fx auth=Basic',
      'api.github.com GET /repos/scratch/web/rules/branches/feat/x auth=Basic',
      'github.com POST /scratch/web.git/git-receive-pack auth=Basic',
      'api.github.com PUT /repos/scratch/web/pulls/1/merge auth=Bearer',
      'api.github.com POST /repos/scratch/web/issues/1/comments auth=Bearer',
      'slack.com POST /api/chat.postMessage auth=Bearer',
    ])
    expect(pushed()).toContain('refs/heads/feat/x')
    const asks = (await egressAsks(task)).map((row) => row.text)
    expect(asks, 'only the merge asked').toHaveLength(1)
    expect(asks[0]).toMatch(/^Merge scratch\/web#1/)
  }, 240_000)

  it("asks once about the agent's own merge: its Yes to the command lets that merge through", async () => {
    upstream.seen.length = 0
    const before = (await egressAsks(task)).length
    const merge = 'GH_TOKEN=x gh api -X PUT repos/scratch/web/pulls/2/merge -f merge_method=squash'
    await run.turn(task, [{ call: { tool: 'sh', args: { cmd: merge } } }, { say: 'merged' }])
    expect(seen()).toContain('api.github.com PUT /repos/scratch/web/pulls/2/merge auth=Bearer')
    expect(await egressAsks(task), 'the proxy did not ask again').toHaveLength(before)
  }, 120_000)
})
