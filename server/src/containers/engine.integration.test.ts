import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, describe, expect, it } from 'vitest'
import { findBinary } from '../binaries.js'
import { detectScopeHost } from '../memory-scope.js'
import { bwrapArgs } from '../sandbox-bwrap.js'
import { joinEngine } from '../sandbox-docker.js'
import { systemMounts, type Mount } from '../sandbox-mounts.js'
import { endEngine, engineDirs, ensureEngine } from './engine.js'
import { engineHost } from './prereqs.js'

const run = promisify(execFile)
// Unit tests turn scopes off; this test needs the host's own, as an agent's engine does.
const host = engineHost().missing === null ? await detectScopeHost(true) : null
const dir = fs.mkdtempSync(path.join(os.homedir(), '.seti-engine-test-'))
const home = path.join(dir, 'home')
const mounts: Mount[] = [
  ...systemMounts(),
  { kind: 'bind', src: home, dest: home },
  { kind: 'bind', src: path.join(dir, 'tmp'), dest: '/tmp' },
  { kind: 'ro-bind', src: path.join(dir, 'run'), dest: '/run/seti' },
]

/** Runs a command as the agent would: inside the engine's namespaces, in a sandbox of its own. */
async function asAgent(pid: number, command: string[]): Promise<string> {
  const { uid, gid } = os.userInfo()
  const ids = ['--uid', String(uid), '--gid', String(gid)]
  const [file = '', ...args] = [...joinEngine(findBinary('nsenter'), pid), findBinary('bwrap'), ...ids]
  const env = { PATH: process.env.PATH ?? '', HOME: home, DOCKER_HOST: 'unix:///tmp/seti-containers/docker.sock' }
  const { stdout } = await run(file, [...args, ...bwrapArgs(mounts, home, false, false), '--', ...command], { env })
  return stdout.trim()
}

afterAll(async () => {
  await endEngine('engine-test', dir)
  fs.rmSync(dir, { recursive: true, force: true })
})

describe.skipIf(host === null)('an agent container engine on this host', () => {
  it('starts behind the sandbox, serves the agent as its own user and leaves nothing behind', async () => {
    for (const sub of ['home', 'tmp', 'run']) {
      fs.mkdirSync(path.join(dir, sub), { recursive: true, mode: 0o700 })
    }
    fs.writeFileSync(path.join(home, 'Dockerfile'), 'FROM scratch\nCOPY note /note\n')
    fs.writeFileSync(path.join(home, 'note'), 'built\n')
    if (host === null) {
      throw new Error('no scope host')
    }
    const cap = { high_mb: 2048, max_mb: 2048, swap_max_mb: 0 }
    const scope = { host, taskId: 'engine-test', kind: 'containers' as const, cap, cpu: { quota_percent: null } }
    const pid = await ensureEngine({ taskId: 'engine-test', dir, home, mounts, scope })
    expect(await asAgent(pid, ['id', '-u'])).toBe(String(os.userInfo().uid))
    expect(await asAgent(pid, ['docker', 'info', '--format', '{{.DockerRootDir}}'])).toBe(
      path.join(home, '.local/share/seti-containers'),
    )
    await asAgent(pid, ['docker', 'build', '-q', '-t', 'seti-test/note', home])
    expect(await asAgent(pid, ['docker', 'image', 'ls', '-q', 'seti-test/note'])).not.toBe('')
    expect(await asAgent(pid, ['cat', '/proc/net/dev'])).toContain('docker0')
    await endEngine('engine-test', dir)
    const { tmp, data } = engineDirs(dir)
    expect([fs.existsSync(tmp), fs.existsSync(data)]).toEqual([false, false])
  }, 120_000)
})
