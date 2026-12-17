import { describe, expect, it } from 'vitest'
import type { Mount } from './sandbox-mounts.js'
import { ownView } from './sandbox-own-view.js'

const HOME = '/home/u'
const ownHome: Mount = { kind: 'tmpfs', dest: HOME }
const ownTmp: Mount = { kind: 'bind', src: '/state/terminal/tmp', dest: '/tmp' }

/** An agent with its private home and /tmp as binds, its work folder under the home, and more. */
const unrooted: Mount[] = [
  { kind: 'ro-bind', src: '/usr', dest: '/usr' },
  { kind: 'bind', src: '/agent/tmp', dest: '/tmp' },
  { kind: 'bind', src: '/agent/home', dest: HOME },
  { kind: 'bind', src: '/home/u/work/agent', dest: '/home/u/work/agent' },
  { kind: 'ro-bind', src: '/home/u/.cargo', dest: '/home/u/.cargo' },
  { kind: 'ro-bind', src: '/agent/blank', dest: '/home/u/.bashrc' },
  { kind: 'bind', src: '/agent/claude', dest: '/home/u/.claude/projects' },
  { kind: 'ro-bind', src: '/agent/ssh', dest: '/home/u/.ssh' },
]

describe('a command view of its own', () => {
  it('puts its home and /tmp where the agent had them, and keeps what is mounted beneath', () => {
    const { mounts } = ownView(unrooted, { replace: [ownHome, ownTmp] }, undefined)
    expect(mounts.map((mount) => `${mount.kind} ${mount.dest}`)).toEqual([
      'ro-bind /usr',
      'bind /tmp',
      `tmpfs ${HOME}`,
      'bind /home/u/work/agent',
      'ro-bind /home/u/.cargo',
      'ro-bind /home/u/.bashrc',
      'bind /home/u/.claude/projects',
      'ro-bind /home/u/.ssh',
    ])
    expect(mounts).toContain(ownTmp)
    expect(mounts.some((mount) => mount.kind === 'bind' && mount.src === '/agent/home')).toBe(false)
  })

  it("covers a rooted agent's home inside its writable folder, before what is mounted beneath it", () => {
    const rooted: Mount[] = [
      { kind: 'bind', src: '/agents/a/rw', dest: '/agents/a/rw' },
      { kind: 'ro-bind', src: '/agent/blank', dest: '/agents/a/rw/home/.bashrc' },
    ]
    const home: Mount = { kind: 'tmpfs', dest: '/agents/a/rw/home' }
    const { mounts } = ownView(rooted, { replace: [home] }, undefined)
    expect(mounts.map((mount) => mount.dest)).toEqual([
      '/agents/a/rw',
      '/agents/a/rw/home',
      '/agents/a/rw/home/.bashrc',
    ])
  })

  it('leaves out an extra mount that would land in a folder the agent writes', () => {
    const extra: Mount[] = [
      { kind: 'ro-bind', src: '/home/u/.config/nvim', dest: '/home/u/.config/nvim' },
      { kind: 'ro-bind', src: '/x', dest: '/home/u/work/agent/x' },
      { kind: 'ro-bind', src: '/y', dest: '/home/u/.claude/projects/y' },
    ]
    const { mounts } = ownView(unrooted, { replace: [ownHome, ownTmp], mounts: extra }, undefined)
    expect(mounts.slice(-1)).toEqual([extra[0]])
  })

  it('drops PATH folders the agent writes and keeps the rest in order', () => {
    const path = ['/home/u/work/agent/bin', '/usr/bin', '/home/u/.cargo/bin', '/home/u/.local/bin', '/opt/x/bin']
    const view = ownView(unrooted, { replace: [ownHome, ownTmp] }, path.join(':'))
    expect(view.path).toBe('/usr/bin:/home/u/.cargo/bin:/home/u/.local/bin:/opt/x/bin')
  })

  it('changes nothing without a replacement, and adds extras after the sandbox mounts', () => {
    const extra: Mount = { kind: 'ro-bind', src: '/rc', dest: '/run/seti-terminal' }
    const path = '/home/u/work/agent/bin:/usr/bin'
    expect(ownView(unrooted, { mounts: [extra] }, path)).toEqual({ mounts: [...unrooted, extra], path })
  })
})
