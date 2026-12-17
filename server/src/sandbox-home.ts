import path from 'node:path'
import type { Mount, SandboxLayout } from './sandbox-mounts.js'
import type { SandboxSsh } from './sandbox-ssh-files.js'

/** Where the sandbox finds the folder of the agent's ssh-agent socket. */
export const SANDBOX_SSH_AGENT = '/run/seti-ssh'

/** Where the sandbox finds the sockets of the masters logged in to its password hosts. */
export const SANDBOX_SSH_MUX = '/run/seti-ssh-mux'

type HomeLayout = Pick<SandboxLayout, 'home' | 'taskDir' | 'rw'>

/** The sandbox's $HOME: a rooted agent's own home at its host path, else the user's home path. */
export const homeInside = (layout: Pick<SandboxLayout, 'home' | 'rw'>): string =>
  layout.rw === undefined ? layout.home : path.join(layout.rw, 'home')

/** A path in the user's home as the sandbox shows it in its own home. */
export const inHomeInside = (layout: Pick<SandboxLayout, 'home' | 'rw'>, file: string): string =>
  path.join(homeInside(layout), path.relative(layout.home, file))

/** The host folders behind the sandbox's own home and /tmp. */
export const ownHostFolders = (layout: HomeLayout): { home: string; tmp: string } => {
  const base = layout.rw ?? layout.taskDir
  return { home: path.join(base, 'home'), tmp: path.join(base, 'tmp') }
}

/**
 * The sandbox's own home and /tmp as it sees them, each with the host folder behind it. A rooted
 * agent's are in its writable folder, which shows them at their host paths too.
 */
export function ownFolders(layout: HomeLayout): { dest: string; src: string }[] {
  const { home, tmp } = ownHostFolders(layout)
  if (layout.rw === undefined) {
    return [
      { dest: '/tmp', src: tmp },
      { dest: layout.home, src: home },
    ]
  }
  return [
    { dest: '/tmp', src: tmp },
    { dest: tmp, src: tmp },
    { dest: home, src: home },
  ]
}

/**
 * The sandbox's own /tmp and home, which hold nothing of the host's: two binds, or for a rooted
 * agent a link from /tmp into its writable folder, which its own bind shows. A link at /tmp
 * leaves no room for a folder mounted under /tmp, so with one /tmp is a bind of its tmp instead.
 */
export function privateMounts(layout: HomeLayout, linkTmp: boolean): Mount[] {
  if (layout.rw !== undefined) {
    const tmp = path.join(layout.rw, 'tmp')
    return [linkTmp ? { kind: 'symlink', target: tmp, dest: '/tmp' } : { kind: 'bind', src: tmp, dest: '/tmp' }]
  }
  return ownFolders(layout).map(({ src, dest }): Mount => ({ kind: 'bind', src, dest }))
}

/**
 * The task's ssh files at ~/.ssh and its agent's socket folder. ssh reads ~/.ssh from the user's
 * entry in the password file, not from $HOME, so a rooted agent gets them in both homes.
 */
export function sshMounts(layout: Pick<SandboxLayout, 'home' | 'rw'>, ssh: SandboxSsh): Mount[] {
  const homes = [...new Set([layout.home, homeInside(layout)])]
  return [
    ...homes.map((home): Mount => ({ kind: 'ro-bind', src: ssh.dir, dest: path.join(home, '.ssh') })),
    { kind: 'ro-bind', src: ssh.agentDir, dest: SANDBOX_SSH_AGENT },
    { kind: 'ro-bind', src: ssh.muxDir, dest: SANDBOX_SSH_MUX },
  ]
}
