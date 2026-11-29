import { describe, expect, it } from 'vitest'
import { hostEnv, launchOf } from './mcp-host-process.js'
import type { HostEntry } from './mcp-host.js'

const ENTRY: HostEntry = { name: 'chat', command: 'uv', args: ['run', 'main.py'], env: { TOKEN_FILE: 'x' }, cwd: null }

describe('how Seti starts a server on the host', () => {
  it("passes the user's basics and the entry's own variables, and none of Seti's", () => {
    const env = hostEnv(ENTRY, { HOME: '/home/u', PATH: '/bin', SETI_API_TOKEN: 't', ANTHROPIC_API_KEY: 'k' })
    expect(env).toEqual({ HOME: '/home/u', PATH: '/bin', TOKEN_FILE: 'x' })
  })

  it('runs the program as an argument list, in a capped scope bound to Seti when the host has one', () => {
    expect(launchOf(ENTRY, null)).toEqual({ command: 'uv', args: ['run', 'main.py'], unit: null })
    const host = { systemdRun: '/usr/bin/systemd-run', systemctl: '/usr/bin/systemctl', runtimeDir: '/run/user/1' }
    const launch = launchOf(ENTRY, { ...host, bindTo: 'seti.service', cpu: true })
    expect(launch.command).toBe('/usr/bin/systemd-run')
    expect(launch.args).toEqual(expect.arrayContaining(['MemoryMax=1024M', 'TasksMax=64', 'CPUQuota=100%']))
    expect(launch.args).toContain(`--unit=${launch.unit ?? ''}`)
    expect(launch.args.slice(-4)).toEqual(['--', 'uv', 'run', 'main.py'])
  })
})
