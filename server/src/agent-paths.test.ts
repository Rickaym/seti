import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentPaths, newAgentRoot, workFolderOf, writableBindOf } from './agent-paths.js'
import { AGENTS_ROOT, SANDBOX_ROOT, SCRATCH_ROOT, SETI_HOME } from './config.js'
import { tasks } from './db.js'
import { agentPathsById, agentRoots } from './store/agent-roots.js'

const ROOT = '/data/agents/a1'

describe('agentPaths', () => {
  it('keeps an agent without a root in the older layout', () => {
    const state = path.join(SANDBOX_ROOT, 'a1')
    const files = path.join(SETI_HOME, 'workspace', 'a1')
    expect(agentPaths({ id: 'a1', root: null })).toEqual({
      root: null,
      files,
      secrets: path.join(files, 'secrets'),
      state,
      home: path.join(state, 'home'),
      tmp: path.join(state, 'tmp'),
      run: path.join(state, 'run'),
      ssh: path.join(state, 'ssh'),
      sshAgent: path.join(state, 'ssh-agent'),
      sshMaster: path.join(state, 'ssh-master'),
      sshMux: path.join(state, 'ssh-mux'),
      sshJumps: path.join(state, 'ssh-jumps'),
      maintenance: path.join(state, 'maintenance'),
    })
    expect(writableBindOf({ id: 'a1', root: null })).toBeNull()
  })

  it('puts every folder of an agent with a root under it, home and tmp in its writable bind', () => {
    expect(agentPaths({ id: 'a1', root: ROOT })).toEqual({
      root: ROOT,
      files: `${ROOT}/files`,
      secrets: `${ROOT}/secrets`,
      state: ROOT,
      home: `${ROOT}/rw/home`,
      tmp: `${ROOT}/rw/tmp`,
      run: `${ROOT}/run`,
      ssh: `${ROOT}/ssh`,
      sshAgent: `${ROOT}/ssh-agent`,
      sshMaster: `${ROOT}/ssh-master`,
      sshMux: `${ROOT}/ssh-mux`,
      sshJumps: `${ROOT}/ssh-jumps`,
      maintenance: `${ROOT}/maintenance`,
    })
    expect(writableBindOf({ id: 'a1', root: ROOT })).toBe(`${ROOT}/rw`)
  })

  it('gives a new agent a root named by its id in the agents root', () => {
    expect(AGENTS_ROOT).toBe(path.join(SETI_HOME, 'agents'))
    expect(newAgentRoot('a1')).toBe(path.join(AGENTS_ROOT, 'a1'))
  })
})

describe('workFolderOf', () => {
  const scratch = path.join(SCRATCH_ROOT, 'fix-login-a1b2c3d4')

  it('finds the scratch folder Seti made for an agent without a root', () => {
    expect(workFolderOf({ id: 'a1b2c3d4-0000', root: null, cwd: scratch, dirs: [] })).toBe(scratch)
    expect(workFolderOf({ id: 'a1b2c3d4-0000', root: null, cwd: '/srv/repo', dirs: [scratch] })).toBe(scratch)
    expect(workFolderOf({ id: 'a1b2c3d4-0000', root: null, cwd: '/srv/repo', dirs: [] })).toBeNull()
  })

  it('answers the work folder in the writable bind of an agent with a root', () => {
    expect(workFolderOf({ id: 'a1', root: ROOT, cwd: '/srv/repo', dirs: [] })).toBe(`${ROOT}/rw/work`)
  })
})

describe('agentPathsById', () => {
  it('reads the root an agent has, and the older layout for one without or unknown', async () => {
    const id = `paths-${String(Date.now())}`
    await tasks.insert({ id, title: 'paths', repo_id: null, cwd: '/srv/repo', worktree: false, pr_urls: [] })
    expect((await tasks.get(id))?.root).toBeNull()
    expect((await agentPathsById(id)).root).toBeNull()
    await agentRoots.set(id, ROOT)
    expect(await agentRoots.get(id)).toBe(ROOT)
    expect((await tasks.get(id))?.root).toBe(ROOT)
    expect((await agentPathsById(id)).files).toBe(`${ROOT}/files`)
    expect(await agentRoots.get('no-such-agent')).toBeNull()
  })
})
