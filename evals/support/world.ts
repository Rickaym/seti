import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import type { Sealed } from '../../server/src/prove/instance.js'
import type { Case } from './case.js'
import { headOf, type FakeGitHub, type FakeGitHubState } from './gh.js'

const FAST_PR_POLL_MS = '3000'

/** The parts of a user's setup an agent gets, and nothing else a folder may hold. */
const HOUSE_PARTS = ['CLAUDE.md', 'skills', 'agents']

const namesIn = (house: string, folder: string) =>
  fs.existsSync(path.join(house, folder)) ? fs.readdirSync(path.join(house, folder)) : []

/** The skills and subagents of a house, by name, and their files. */
export const houseSkills = (house: string) => namesIn(house, 'skills')
export const houseAgents = (house: string) => namesIn(house, 'agents').map((name) => path.basename(name, '.md'))
export const houseFiles = (house: string) => [...namesIn(house, 'skills'), ...namesIn(house, 'agents')]

/** Links the house in, since the sandbox mounts each part read-only from where it lies. */
function furnish(house: string, claudeHome: string): void {
  fs.mkdirSync(claudeHome, { recursive: true })
  HOUSE_PARTS.filter((part) => fs.existsSync(path.join(house, part))).forEach((part) => {
    fs.symlinkSync(path.join(house, part), path.join(claudeHome, part))
  })
}

/** Where a run's private Seti keeps what the case gives it and what its fakes record. */
export const worldOf = (root: string) => ({
  claudeHome: path.join(root, 'claude', '.claude'),
  programs: path.join(root, 'bin'),
  github: path.join(root, 'bin', 'github.json'),
  calls: path.join(root, 'calls'),
})

/**
 * A private Seti for one case: the user setup of the case's house, the case's fake services
 * and nothing of the real user's but the model token Seti's proxy adds.
 */
export const sealedWorld =
  (each: Pick<Case, 'services' | 'house'>, model: string) =>
  (root: string): Sealed => {
    const world = worldOf(root)
    return {
      programs: [world.programs],
      env: { SETI_PR_POLL_MS: FAST_PR_POLL_MS, SETI_POLLER_LOOPBACK: '1' },
      seed: () => {
        fs.mkdirSync(world.programs, { recursive: true })
        fs.mkdirSync(world.calls, { recursive: true })
        furnish(each.house, world.claudeHome)
        const settings = { env: { ANTHROPIC_DEFAULT_OPUS_MODEL: model } }
        fs.writeFileSync(path.join(world.claudeHome, 'settings.json'), JSON.stringify(settings))
        fs.copyFileSync(path.join(import.meta.dirname, 'gh.ts'), path.join(world.programs, 'gh.ts'))
        const gh = `#!/bin/sh\nexec "${process.execPath}" "${path.join(world.programs, 'gh.ts')}" "$@"\n`
        fs.writeFileSync(path.join(world.programs, 'gh'), gh, { mode: 0o755 })
        const servers = each.services.map(({ file, service }) => [
          service.name,
          {
            command: process.execPath,
            args: [path.join(import.meta.dirname, 'service.ts'), file, path.join(world.calls, `${service.name}.jsonl`)],
          },
        ])
        const config = { hasCompletedOnboarding: true, mcpServers: Object.fromEntries(servers) as object }
        fs.writeFileSync(path.join(root, 'claude', '.claude.json'), JSON.stringify(config), { mode: 0o600 })
      },
    }
  }

function saveGitHub(root: string, state: FakeGitHubState): void {
  const { github } = worldOf(root)
  fs.writeFileSync(`${github}.next`, JSON.stringify(state))
  fs.renameSync(`${github}.next`, github)
}

/** Moves the case's pull request to its next phase, such as a failed check. */
export function moveGitHub(root: string, phase: number): void {
  const state = JSON.parse(fs.readFileSync(worldOf(root).github, 'utf8')) as FakeGitHubState
  saveGitHub(root, { ...state, phase, judged: headOf(state) })
}

/**
 * Puts the case's files in the agent's folder and runs its setup.sh there, whose REMOTE is where
 * a pushed branch lands. Returns the pull request the agent owns, if the case has one.
 */
export function layWorkspace(each: Case, root: string, cwd: string): string | null {
  const remote = path.join(path.dirname(cwd), 'remotes', 'origin.git')
  const files = path.join(each.dir, 'workspace')
  if (fs.existsSync(files)) {
    fs.cpSync(files, cwd, { recursive: true })
  }
  const setup = path.join(each.dir, 'setup.sh')
  if (fs.existsSync(setup)) {
    const env = { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: path.join(root, 'home'), REMOTE: remote }
    execFileSync('/bin/bash', [setup], { cwd, env, stdio: ['ignore', 'ignore', 'inherit'] })
  }
  const file = path.join(each.dir, 'github.json')
  if (!fs.existsSync(file)) {
    return null
  }
  const github = JSON.parse(fs.readFileSync(file, 'utf8')) as FakeGitHub
  const args = ['--git-dir', remote, 'rev-parse', github.branch]
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- the git of the person's own PATH
  const first = execFileSync('git', args, { encoding: 'utf8' }).trim()
  saveGitHub(root, { ...github, remote, first, phase: null, judged: null })
  return `https://github.com/${github.slug}/pull/${String(github.number)}`
}

/**
 * Serves the case's status.json, path by path, on an address the sandbox's proxy can be allowed
 * to reach; its other answers are 404. Null when the case has none.
 */
export async function serveStatus(each: Case): Promise<{ host: string; close: () => void } | null> {
  const file = path.join(each.dir, 'status.json')
  if (!fs.existsSync(file)) {
    return null
  }
  const pages = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  const server = http.createServer((request, response) => {
    const page = pages[(request.url ?? '/').split('?')[0] ?? '/']
    response.writeHead(page === undefined ? 404 : 200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(page ?? { error: 'not found' }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.2', resolve))
  const { address, port } = server.address() as AddressInfo
  return {
    host: `${address}:${String(port)}`,
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}
