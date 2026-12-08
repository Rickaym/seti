import path from 'node:path'
import { CONTAINER_PROXY_URL, SANDBOX_DOCKER_SOCKET } from '@seti/shared'

/** Where the engine keeps its run state and socket: the agent's own /tmp, shared by its sandboxes. */
export const ENGINE_TMP = path.dirname(SANDBOX_DOCKER_SOCKET)

/** The engine's own scratch, a tmpfs no sandbox of the agent sees. */
export const ENGINE_PRIVATE = '/run/seti-engine'

/** Where the engine stores images, containers and volumes, under the agent's private home. */
export const engineDataDir = (home: string) => `${home}/.local/share/seti-containers`

/** The argument the cgroup launcher replaces with the engine's delegated cgroup folder. */
export const CGROUP_SLOT = '@SETI_ENGINE_CGROUP@'

/** The address in the engine's network where containers reach the agent's egress proxy. */
const CONTAINER_PROXY_ADDRESS = new URL(CONTAINER_PROXY_URL).hostname

/**
 * Runs on the host as the engine scope's first process: it moves itself to the scope's `engine`
 * leaf, enables the scope's controllers below it, and execs its arguments with the engine
 * folder in place of the slot, so the scope's own limits stay out of the engine's view.
 */
export const CGROUP_LAUNCHER = [
  'set -e',
  "cg=/sys/fs/cgroup$(sed -n 's/^0:://p' /proc/self/cgroup)",
  'mkdir -p "$cg/engine/daemon"',
  'echo $$ > "$cg/engine/daemon/cgroup.procs"',
  'for c in $(cat "$cg/cgroup.controllers"); do',
  '  echo "+$c" > "$cg/cgroup.subtree_control"',
  '  echo "+$c" > "$cg/engine/cgroup.subtree_control"',
  'done',
  'first=1',
  'for a do',
  '  if [ "$first" = 1 ]; then set --; first=0; fi',
  `  if [ "$a" = '${CGROUP_SLOT}' ]; then set -- "$@" "$cg/engine"; else set -- "$@" "$a"; fi`,
  'done',
  'exec "$@"',
].join('\n')

/**
 * Runs as root of the engine's first user namespace, which holds the user's subordinate range: it
 * starts the second stage one user namespace deeper, with its own network, maps it one to one
 * along the first namespace's two extents, then waits. $1 is the second stage, $2 the range size.
 */
export const ROOT_STAGE = (bwrap: string) =>
  [
    'set -e',
    `d=${ENGINE_PRIVATE}`,
    'mkfifo -m 600 "$d/blk" "$d/info"',
    `${bwrap} --unshare-user --uid 0 --gid 0 --cap-add ALL --unshare-net --userns-block-fd 5 --info-fd 6 \\`,
    '  --die-with-parent --bind / / --proc /proc --dev /dev -- /bin/sh -c "$1" 5<"$d/blk" 6>"$d/info" &',
    'exec 7>"$d/blk"',
    `child=$(head -c 400 "$d/info" | grep -o '"child-pid": [0-9]*' | grep -o '[0-9]*$')`,
    `/usr/bin/printf '0 0 1\\n1 1 %s\\n' "$2" > "/proc/$child/uid_map"`,
    `/usr/bin/printf '0 0 1\\n1 1 %s\\n' "$2" > "/proc/$child/gid_map"`,
    'echo go >&7',
    'wait',
  ].join('\n')

export interface EngineTools {
  mount: string
  ip: string
  socat: string
  setpriv: string
  dockerd: string
}

/** dockerd's settings: storage in the agent's home, state and socket in its /tmp. */
const daemonConfig = (home: string) =>
  JSON.stringify({
    'data-root': engineDataDir(home),
    'exec-root': `${ENGINE_TMP}/exec`,
    pidfile: `${ENGINE_TMP}/dockerd.pid`,
    hosts: [`unix://${SANDBOX_DOCKER_SOCKET}`],
    group: 'root',
  })

/** dockerd loads no AppArmor profile when this reads N; it cannot load one in a namespace. */
const APPARMOR_SWITCH = '/sys/module/apparmor/parameters/enabled'

/**
 * Runs as root of the second user namespace: AppArmor hidden from dockerd by a mount of its own
 * (a locked one would keep containers from mounting sysfs), loopback up with the proxy's address,
 * a bridge from port 3128 to the agent's proxy socket for dockerd, the agent and containers, and
 * then dockerd.
 */
export const ENGINE_STAGE = (tools: EngineTools, home: string) =>
  [
    'set -e',
    `mkdir -p ${ENGINE_TMP}/exec "${engineDataDir(home)}"`,
    `cat > ${ENGINE_PRIVATE}/daemon.json <<'SETI'`,
    daemonConfig(home),
    'SETI',
    `if [ -e ${APPARMOR_SWITCH} ]; then echo N > ${ENGINE_PRIVATE}/apparmor-off`,
    `  ${tools.mount} --bind ${ENGINE_PRIVATE}/apparmor-off ${APPARMOR_SWITCH}; fi`,
    `${tools.ip} link set lo up`,
    `${tools.ip} addr add ${CONTAINER_PROXY_ADDRESS}/32 dev lo`,
    `${tools.setpriv} --pdeathsig KILL ${tools.socat} TCP-LISTEN:3128,fork,reuseaddr UNIX-CONNECT:/run/seti/proxy.sock 2>/dev/null &`,
    `exec ${tools.dockerd} --config-file ${ENGINE_PRIVATE}/daemon.json`,
  ].join('\n')
