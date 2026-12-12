import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { promisify } from 'node:util'
import { serve } from '@hono/node-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { findBinary } from './binaries.js'
import { CLAUDE_HOME, SETI_HOME } from './config.js'
import { credential } from './credentials.js'
import { sql } from './db.js'
import { projectSlug } from './sandbox-mounts.js'
import { sandboxContext } from './session-options.js'
import { setSharing } from './shares.js'
import { rootMoves } from './store/root-moves.js'
import { nestedAgent, worktreeAgent } from './test-agent-shapes.js'
import { listing, oldAgent, reload, write, type OldAgent } from './test-old-agent.js'

const run = promisify(execFile)
const bwrap = (() => {
  try {
    execFileSync(findBinary('bwrap'), ['--unshare-user', '--unshare-net', '--ro-bind', '/', '/', 'true'])
    return true
  } catch {
    return false
  }
})()
const CLI = path.join(import.meta.dirname, 'root-move-cli.ts')
const scratch = fs.mkdtempSync(path.join(path.dirname(SETI_HOME), 'roots-cli-'))
const tokenFile = path.join(scratch, 'local-token-user')
const server = serve({ fetch: createApp().fetch, port: 0, hostname: '127.0.0.1' })

beforeAll(async () => {
  await setSharing(true)
  fs.writeFileSync(tokenFile, credential('local-token-user') ?? '', { mode: 0o600 })
  if (!server.listening) {
    await new Promise<void>((resolve) => server.once('listening', resolve))
  }
})

afterAll(() => {
  server.close()
})

/** Runs `seti roots` as the operator does, against the test server; its exit code and output. */
async function roots(...args: string[]): Promise<{ code: number; out: string }> {
  const { port } = server.address() as AddressInfo
  const env = { ...process.env, SETI_PORT: String(port), SETI_TOKEN_FILE: tokenFile, SETI_HOME: scratch }
  try {
    const { stdout } = await run(process.execPath, ['--import', 'tsx', CLI, ...args], { env })
    return { code: 0, out: stdout }
  } catch (e) {
    const failed = e as { code: number; stdout: string; stderr: string }
    return { code: failed.code, out: `${failed.stdout}${failed.stderr}` }
  }
}

/** A dream trash item of the agent whose file came from its working folder. */
async function trashed(agent: OldAgent): Promise<number> {
  const [dream] = await sql<{ id: number }[]>`INSERT INTO dream_run (task_id, night, kind, state, model, started_at)
    VALUES (${agent.task.id}, '2026-12-01', 'dream', 'done', 'm', '2026-12-01T00:00:00Z') RETURNING id`
  const [proposal] = await sql<{ id: number }[]>`INSERT INTO dream_proposal
      (run_id, task_id, kind, target, reason, state, created_at)
    VALUES (${dream?.id ?? 0}, ${agent.task.id}, 'trash', 'notes', 'old', 'done', '2026-12-01T00:00:00Z') RETURNING id`
  const [item] = await sql<{ id: number }[]>`INSERT INTO trash_item
      (task_id, proposal_id, kind, original_path, trash_path, created_at, purge_after)
    VALUES (${agent.task.id}, ${proposal?.id ?? 0}, 'file', ${path.join(agent.work, 'notes', 'old.md')}, '/trash/x',
      '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z') RETURNING id`
  return item?.id ?? 0
}

/** Whether a sandbox start, which the launch check after a move makes, writes the file. */
const startWrites = (file: string, agent: OldAgent) =>
  file === agent.sandbox || file.startsWith(`${agent.sandbox}${path.sep}`) || path.basename(file) === 'config.worktree'

/** The listing without what a sandbox start writes: its state and git's per-worktree config. */
const outsideSandbox = (all: Map<string, string>, agent: OldAgent) =>
  new Map([...all].filter(([file]) => !startWrites(file, agent)))

const trashPath = async (id: number) =>
  (await sql<{ original_path: string }[]>`SELECT original_path FROM trash_item WHERE id = ${id}`).at(0)?.original_path

describe('seti roots, run as the operator runs it', () => {
  it('plans, moves, verifies and undoes one agent, rewriting its dream trash and back', async () => {
    const agent = await oldAgent('Cli one')
    const item = await trashed(agent)
    const before = await listing()

    const plan = await roots('plan', agent.task.id)
    expect(plan.code).toBe(0)
    expect(plan.out).toContain(`READY ${agent.task.id} "Cli one"`)
    expect(plan.out).toMatch(
      /runtime claude, sandboxed yes, docker no, keeps its working directory no, moves folder into rw\/work, verified no, [\d.]+ MB in all/,
    )
    expect(plan.out).toContain(`${agent.work} -> `)

    const moved = await roots('move', agent.task.id)
    expect(moved).toMatchObject({ code: 0 })
    expect(moved.out).toContain(`MOVED ${agent.task.id}`)
    expect(moved.out).toMatch(/^(Launch check passed|Sandbox unavailable) after the root move: .+\.$/m)
    const root = (await reload(agent.task.id)).root ?? ''
    expect(await trashPath(item)).toBe(path.join(root, 'rw', 'work', 'notes', 'old.md'))
    const undone = await roots('undo', agent.task.id)
    expect(undone).toMatchObject({ code: 0 })
    expect(undone.out).toContain(`UNDONE ${agent.task.id}`)
    expect(await trashPath(item)).toBe(path.join(agent.work, 'notes', 'old.md'))
    expect(outsideSandbox(await listing(), agent)).toEqual(outsideSandbox(before, agent))

    expect((await roots('move', agent.task.id)).code).toBe(0)
    const verified = await roots('verify', agent.task.id)
    expect(verified.out).toMatch(/^the root +pass$/m)
    if (bwrap) {
      expect(verified.out, verified.out).not.toContain('FAIL')
      expect(verified.code).toBe(0)
      expect(verified.out).toMatch(/^a hard link from the home cache into the working folder +pass$/m)
      expect(verified.out).toMatch(/^the venv .+ runs by its old path +pass$/m)
      expect((await rootMoves.get(agent.task.id))?.verified_at).not.toBeNull()
    }
    expect(verified.out).toMatch(/^session .+\.jsonl \(\d+ bytes\) +pass$/m)
    expect(verified.out.split('\n').some((line) => line.startsWith('project folder ') && line.endsWith(' pass'))).toBe(
      true,
    )
    const again = await roots('undo', agent.task.id)
    expect(again.out).toContain(`UNDONE ${agent.task.id}`)
    expect(await trashPath(item)).toBe(path.join(agent.work, 'notes', 'old.md'))
    expect((await reload(agent.task.id)).cwd).toBe(agent.clone)
  }, 300_000)

  it('move-all holds a kind no move made since kinds were recorded vouches for', async () => {
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE archived_at IS NULL`
    const first = await oldAgent('Cli held first')
    const next = await oldAgent('Cli held next')
    const nested = await nestedAgent('Cli held nested')
    const none = await roots('move-all')
    expect(none.out).toContain(
      `HELD ${first.task.id}: no move of its kind (sandboxed scratch) passed verify yet; move and verify one by hand first`,
    )
    expect(await rootMoves.get(first.task.id)).toBeUndefined()

    expect((await roots('move', first.task.id)).code).toBe(0)
    await sql`UPDATE agent_root_move SET record = record - 'kind', verified_at = ${new Date().toISOString()}
      WHERE task_id = ${first.task.id}`
    const before = await roots('move-all')
    expect(before.out).toContain(`HELD ${next.task.id}: no move of its kind (sandboxed scratch)`)
    expect((await reload(next.task.id)).root).toBeNull()

    await sql`UPDATE agent_root_move SET record = jsonb_set(record, '{kind}', '"sandboxed scratch"')
      WHERE task_id = ${first.task.id}`
    const plan = await roots('plan', '--all')
    expect(plan.out).toContain('  kind sandboxed scratch, a verified move of this kind yes')
    expect(plan.out).toContain('  kind nested cwd, a verified move of this kind no')
    const tried = await roots('move-all')
    expect(tried.out).toContain(`HELD ${nested.task.id}: no move of its kind (nested cwd)`)
    expect(tried.out).toContain(`MOVED ${next.task.id}`)
    expect((await reload(nested.task.id)).root).toBeNull()
    expect((await roots('move-all', '--before-any-agent-is-verified')).code).toBe(2)
  }, 300_000)

  it('move-all verifies each agent right after its move, undoes the first that fails and stops', async () => {
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE archived_at IS NULL`
    const hours = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString()
    const first = await oldAgent('Cli first')
    const broken = await oldAgent('Cli broken')
    const docker = await oldAgent('Cli docker')
    const last = await oldAgent('Cli last')
    await sql`UPDATE task SET updated_at = ${hours(3)}, docker = TRUE WHERE id = ${docker.task.id}`
    await sql`UPDATE task SET updated_at = ${hours(4)} WHERE id = ${broken.task.id}`
    await sql`UPDATE task SET updated_at = ${hours(5)} WHERE id = ${last.task.id}`
    expect((await roots('move', first.task.id)).code).toBe(0)
    await rootMoves.verified(first.task.id, new Date().toISOString())
    fs.rmSync(path.join(CLAUDE_HOME, 'projects', projectSlug(broken.clone), `${broken.sessionId}.jsonl`))
    const before = await listing()

    const all = await roots('move-all')
    expect(all.code).toBe(1)
    const lines = all.out.split('\n')
    expect(lines).toContain(
      `HELD ${docker.task.id}: no move of its kind (own Docker) passed verify yet; move and verify one by hand first`,
    )
    expect(lines).toContain(`MOVED ${broken.task.id}`)
    expect(lines.some((line) => line.startsWith('session ') && line.includes('FAIL'))).toBe(true)
    expect(lines).toContain(`FAILED VERIFY ${broken.task.id}; taking its move back`)
    expect(lines).toContain(`UNDONE ${broken.task.id}`)
    expect(lines).toContain('Stopped at the first failure; no later agent was touched.')
    expect((await reload(broken.task.id)).root).toBeNull()
    expect((await rootMoves.get(broken.task.id))?.state).toBe('undone')
    const mine = (files: Map<string, string>, id: string) =>
      [...files].filter(([file]) => file.includes(id.slice(0, 8)))
    expect(fs.lstatSync(broken.work).isDirectory()).toBe(true)
    expect((await reload(broken.task.id)).cwd).toBe(broken.clone)
    expect(await rootMoves.get(last.task.id)).toBeUndefined()
    expect(mine(await listing(), last.task.id)).toEqual(mine(before, last.task.id))
  }, 300_000)

  it('moves an unsandboxed agent, and its launch check has no sandbox to start, which is no failure', async () => {
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE archived_at IS NULL`
    const agent = await nestedAgent('Cli unsandboxed', { sandbox: false })
    const moved = await roots('move', agent.task.id)
    expect(moved.code, moved.out).toBe(0)
    expect(moved.out).toContain(`MOVED ${agent.task.id}`)
    expect(moved.out).toMatch(
      /^(Launch check skipped after the root move: "Cli unsandboxed" runs outside the sandbox|Sandbox unavailable after the root move)/m,
    )
    expect((await roots('undo', agent.task.id)).code).toBe(0)
  }, 300_000)

  it('prints the checklist to follow before a move', async () => {
    const help = await roots('move', '--help')
    expect(help.code).toBe(0)
    expect(help.out).toContain('Checklist before moving agents by hand')
    expect(help.out).toContain('git worktree prune --dry-run')
    expect(help.out).toContain('--recreate-containers')
  })

  it('names each container in the plan and moves one that needs recreating only with the flag', async () => {
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE archived_at IS NULL`
    const agent = await oldAgent('Cli containers')
    await sql`UPDATE task SET docker = TRUE WHERE id = ${agent.task.id}`
    const { home } = sandboxContext()
    const storage = path.join(agent.sandbox, 'home', '.local', 'share', 'seti-containers')
    const config = { Name: '/legacy', State: {}, MountPoints: { '/h': { Type: 'bind', Source: home } } }
    write(path.join(storage, 'containers', 'a'.repeat(64), 'config.v2.json'), JSON.stringify(config))
    const plan = await roots('plan', agent.task.id)
    expect(plan.out).toContain(`  container legacy (aaaaaaaaaaaa): needs recreating: it binds ${home}, which`)
    expect((await roots('move', agent.task.id, '--recreate')).code).toBe(2)
    const left = await roots('move', agent.task.id)
    expect(left.out).toContain(`LEFT ${agent.task.id}: containers need recreating after the move: legacy;`)
    expect((await reload(agent.task.id)).root).toBeNull()
    const moved = await roots('move', agent.task.id, '--recreate-containers')
    expect(moved.out).toContain(`MOVED ${agent.task.id}`)
    expect((await reload(agent.task.id)).root).not.toBeNull()
  }, 300_000)

  it('plan --all shows every agent with detail, and move-all holds a kind no verified move vouches for', async () => {
    await sql`UPDATE task SET archived_at = ${new Date().toISOString()} WHERE archived_at IS NULL`
    const folder = await oldAgent('Cli folder')
    const tree = await worktreeAgent('Cli worktree')
    const all = await roots('plan', '--all')
    expect(all.code).toBe(0)
    expect(all.out).toContain(`READY ${folder.task.id} "Cli folder"`)
    expect(all.out).toContain(`READY ${tree.task.id} "Cli worktree"`)
    expect(all.out).toContain('moves worktree into rw/work')
    expect(all.out).toContain('  kind linked worktree, a verified move of this kind no')
    expect(all.out).toContain(`${tree.worktree} -> `)
    if (!bwrap) {
      return
    }
    expect((await roots('move', folder.task.id)).code).toBe(0)
    expect((await roots('verify', folder.task.id)).code).toBe(0)
    const held = await roots('move-all')
    expect(held.out).toContain(
      `HELD ${tree.task.id}: no move of its kind (linked worktree) passed verify yet; move and verify one by hand first`,
    )
    expect((await reload(tree.task.id)).root).toBeNull()
  }, 300_000)
})
