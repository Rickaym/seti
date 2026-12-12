import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { CLAUDE_HOME } from './config.js'
import { planRootMove } from './root-move-plan.js'
import { moveIntoRoot } from './root-move.js'
import { hostClaudeJson } from './sandbox-mcp.js'
import { projectSlug } from './sandbox-mounts.js'
import { setSharing } from './shares.js'
import { oldAgent, reload, write } from './test-old-agent.js'

const projects = path.join(CLAUDE_HOME, 'projects')

beforeAll(async () => {
  await setSharing(true)
})

afterEach(() => {
  fs.rmSync(hostClaudeJson(), { force: true })
})

/** A transcript whose session ran in `cwd`, as Claude Code writes its first entry. */
const transcript = (cwd: string) => `${JSON.stringify({ type: 'user', cwd, message: 'hi' })}\n`

describe("Claude Code's project folders of a moved agent", () => {
  it('all move, an earlier working directory and a sub-checkout too; another folder stays', async () => {
    const agent = await oldAgent('Every project')
    const earlier = path.join(agent.work, 'notes')
    const sub = path.join(agent.clone, 'packages', 'core')
    write(path.join(projects, projectSlug(earlier), 'a.jsonl'), transcript(earlier))
    write(path.join(projects, projectSlug(earlier), 'memory', 'MEMORY.md'), '- notes\n')
    write(path.join(projects, projectSlug(sub), 'b.jsonl'), transcript(sub))
    const sibling = `${agent.work}-other`
    write(path.join(projects, projectSlug(sibling), 'c.jsonl'), transcript(sibling))
    expect(await moveIntoRoot(agent.task.id, { operator: true })).toMatchObject({ moved: true })
    const work = path.join((await reload(agent.task.id)).root ?? '', 'rw', 'work')
    const moved = (dir: string) => path.join(projects, projectSlug(path.join(work, path.relative(agent.work, dir))))
    expect(fs.readFileSync(path.join(moved(earlier), 'memory', 'MEMORY.md'), 'utf8')).toBe('- notes\n')
    expect(fs.existsSync(path.join(moved(sub), 'b.jsonl'))).toBe(true)
    expect(fs.existsSync(path.join(projects, projectSlug(earlier)))).toBe(false)
    expect(fs.existsSync(path.join(projects, projectSlug(sibling), 'c.jsonl'))).toBe(true)
  })

  it('refuse the move when a folder cannot be told apart', async () => {
    const agent = await oldAgent('Unknown project')
    const unknown = path.join(projects, `${projectSlug(agent.work)}-mystery`)
    write(path.join(unknown, 'memory', 'MEMORY.md'), '- ?\n')
    expect((await planRootMove(agent.task)).refusal).toEqual({
      reason: `no transcript in ${unknown} says which folder it belongs to`,
      lasting: true,
    })
    write(path.join(unknown, 'a.jsonl'), transcript(agent.work))
    expect((await planRootMove(agent.task)).refusal?.reason).toBe(
      `${unknown} holds sessions of ${agent.work}, which has another slug`,
    )
    write(path.join(unknown, 'b.jsonl'), transcript(agent.clone))
    expect((await planRootMove(agent.task)).refusal?.reason).toBe(`${unknown} holds sessions of 2 folders`)
    fs.rmSync(unknown, { recursive: true })
    const mixed = path.join(projects, projectSlug(agent.clone))
    write(path.join(mixed, 'other.jsonl'), transcript(agent.work))
    write(path.join(mixed, 'outside.jsonl'), transcript(path.dirname(agent.work)))
    expect((await planRootMove(agent.task)).refusal?.reason).toBe(`${mixed} holds sessions of 2 folders`)
  })
})

describe('a transcript that is a link', () => {
  it('is never followed: the move is refused', async () => {
    const agent = await oldAgent('Planted link')
    const folder = path.join(projects, projectSlug(agent.clone))
    const outside = path.join(path.dirname(CLAUDE_HOME), 'outside.jsonl')
    write(outside, transcript('/somewhere/else'))
    fs.symlinkSync(outside, path.join(folder, 'planted.jsonl'))
    expect((await planRootMove(agent.task)).refusal).toEqual({
      reason: `${path.join(folder, 'planted.jsonl')} is not a plain file`,
      lasting: true,
    })
  })
})

describe("the user's own MCP servers for a folder that moves", () => {
  it('make the move a lasting skip, naming the folder and never the settings', async () => {
    const agent = await oldAgent('Own servers')
    const config = { projects: { [agent.clone]: { mcpServers: { db: { command: 'db-server', env: { KEY: 'v' } } } } } }
    fs.writeFileSync(hostClaudeJson(), JSON.stringify(config))
    const { refusal } = await planRootMove(agent.task)
    expect(refusal).toEqual({
      reason: `${hostClaudeJson()} has MCP servers of its own for ${agent.clone}; move them to the new path first`,
      lasting: true,
    })
    expect(JSON.stringify(refusal)).not.toContain('db-server')
  })
})
