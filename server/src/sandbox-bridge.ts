import { SANDBOX_RUN } from './sandbox-mounts.js'

/** The loopback port inside a sandbox where socat hands connections to the task's proxy socket. */
export const PROXY_PORT = 3128

const portHex = PROXY_PORT.toString(16).toUpperCase().padStart(4, '0')

/**
 * Bridges the in-sandbox proxy port to the task's socket, waits until it listens, then runs the
 * command. socat dies with the command, else bwrap's init would wait for it and keep the sandbox.
 * In the network of the agent's container engine, the engine's bridge already listens; on Host
 * network the proxy's own loopback listener stands in for the bridge.
 */
export const bridgeScript = (setpriv: string, socat: string, bridged: boolean) =>
  !bridged
    ? 'exec "$@"'
    : [
        `${setpriv} --pdeathsig KILL ${socat} TCP-LISTEN:${String(PROXY_PORT)},bind=127.0.0.1,fork,reuseaddr ` +
          `UNIX-CONNECT:${SANDBOX_RUN}/proxy.sock 2>/dev/null &`,
        'i=0',
        `while [ $i -lt 500 ] && ! grep -q ' 0100007F:${portHex} 00000000:0000 0A' /proc/net/tcp; do`,
        '  sleep 0.01; i=$((i+1))',
        'done',
        'exec "$@"',
      ].join('\n')
