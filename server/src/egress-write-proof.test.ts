import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CODEX_SETTINGS_DEFAULTS, DEFAULT_PROFILE_ID, type Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { sweepCodex } from './codex-install.js'
import { CODEX_ROOT } from './config.js'
import { sql, tasks } from './db.js'
import { answerPermission } from './permission-rules.js'
import type { Step } from './runtimes/conformance/script.js'
import { githubTokens } from './secrets.js'
import { endSession } from './session-control.js'
import { isRunning } from './session-mirror.js'
import { codexSettings } from './store/codex-settings.js'
import { taskInputs } from './store/inputs.js'
import { permissionRequests } from './store/permissions.js'
import { routeEgressForTests } from './task-proxy.js'
import { proofRuns } from './test-codex-proof-suite.js'
import { proofRun, type ProofRun } from './test-codex-proof.js'
import { modelUpstream } from './test-codex-upstream.js'
import { clearConnections, keyConnection } from './test-connections.js'
import { bareRepository, startGitUpstream } from './test-git-upstream.js'

/** The requests for the three GitHub writes, in the order they sort. */
const HELD = ['Comment on scratch/web#1', 'Merge scratch/web#1', 'Push feat/x to scratch/web']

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

  it('holds what the script sends to GitHub until the user allows it, and lets it through once', async () => {
    const tests: Step[] = [{ call: { tool: 'sh', args: { cmd: 'pnpm test' } } }, { say: 'done' }]
    const woken: Step[] = [{ say: 'noted' }]
    await run.turn(task, tests, woken, woken)
    await vi.waitFor(async () => {
      expect(await egressAsks(task)).toHaveLength(3)
    }, 20_000)
    for (const request of await permissionRequests.pending(task.id)) {
      await answerPermission(task, request.id, { decision: 'allow' })
    }
    expect((await egressAsks(task)).map((row) => row.text).toSorted((a, b) => a.localeCompare(b, 'en'))).toEqual(HELD)
    expect(seen(), 'no write reached GitHub; Slack connections are not checked').toEqual([
      'github.com GET /scratch/web.git/info/refs?service=git-receive-pack auth=Basic',
      'slack.com POST /api/chat.postMessage auth=Bearer',
    ])
    expect(pushed()).toBe('')
    await vi.waitFor(async () => {
      expect(await taskInputs.pending(task.id, 10), 'the Allows woke the agent, which read them').toEqual([])
      expect((await tasks.get(task.id))?.status).not.toBe('running')
    }, 20_000)

    await vi.waitFor(() => {
      for (const headline of HELD) {
        expect(run.model.told()).toContain(`The user allowed: ${headline}`)
      }
      expect(isRunning(task.id), 'the turns the Allows woke have ended').toBe(false)
    }, 20_000)
    upstream.seen.length = 0
    await run.turn(task, tests, woken, woken)
    expect(seen()).toEqual([
      'github.com GET /scratch/web.git/info/refs?service=git-receive-pack auth=Basic',
      'github.com POST /scratch/web.git/git-receive-pack auth=Basic',
      'api.github.com PUT /repos/scratch/web/pulls/1/merge auth=Bearer',
      'api.github.com POST /repos/scratch/web/issues/1/comments auth=Bearer',
      'slack.com POST /api/chat.postMessage auth=Bearer',
    ])
    expect(pushed()).toContain('refs/heads/feat/x')
    expect(await egressAsks(task), 'each Allow once let its write through, asking nothing more').toHaveLength(3)
  }, 240_000)
})
