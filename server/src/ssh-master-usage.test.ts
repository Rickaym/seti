import { describe, expect, it } from 'vitest'
import { freshUsage, observe } from './ssh-master-usage.js'

const read = (lines: readonly string[]) => lines.reduce(observe, freshUsage())

describe("a master's usage", () => {
  it('counts a refused session as the server refusing a second session, and nothing else', () => {
    const session = read([
      'debug1: channel 2: new session [client-session] (inactive timeout: 0)',
      'channel 2: open failed: connect failed: ',
      'debug1: channel 2: free: client-session, nchannels 3',
    ])
    expect(session).toMatchObject({ budget: null, served: 0, active: 0 })
    const forwards = read([
      'debug1: channel 1: new direct-tcpip [direct-tcpip] (inactive timeout: 0)',
      'channel 1: open failed: administratively prohibited: ',
      'debug1: channel 4: new stdio-forward [stdio-forward] (inactive timeout: 0)',
      'channel 4: open failed: connect failed: ',
      'motd: channel 5: open failed: connect failed: ',
    ])
    expect(forwards.budget).toBeNull()
  })

  it("tells the server's end from the agent's ssh -O exit", () => {
    const agent = read([
      'debug1: channel 0: free: /run/seti-ssh-mux/0123456789abcdef/s, nchannels 1',
      'debug1: Exit status -1',
    ])
    expect(agent.serverEnded).toBe(false)
    for (const line of [
      'Received disconnect from 192.0.2.7 port 22:11: Session closed',
      'Connection to 192.0.2.7 closed by remote host.',
      'Timeout, server 192.0.2.7 not responding.',
    ]) {
      expect(read([line]).serverEnded).toBe(true)
    }
    expect(read(['x Connection to 192.0.2.7 closed by remote host.']).serverEnded).toBe(false)
  })

  it("keeps only ssh's own words about sessions and the end, short, clean and at most ten", () => {
    const usage = read([
      'debug1: channel 2: new session [client-session] (inactive timeout: 0)',
      'debug1: channel 2: setting env LANG = "C"',
      'debug1: Sending command: cat secret-file',
      'debug1: channel 2: free: client-session, nchannels 3',
      'Received disconnect from 192.0.2.7 port 22:2: bye token=ghp_abcdefghijklmnopqrstuvwxyz0123456789 \u001b[31m',
      'debug1: Exit status 0',
    ])
    expect(usage.tail).toEqual([
      'debug1: channel 2: new session',
      'debug1: channel 2: free: client-session',
      'Received disconnect from 192.0.2.7 port 22:2:',
      'debug1: Exit status 0',
    ])
    const many = read(
      Array.from({ length: 30 }, (_, at) => `debug1: channel ${String(at)}: new session [client-session]`),
    )
    expect(many.tail).toHaveLength(10)
    const odd = read([`Disconnected from ${'a'.repeat(300)} port 22`])
    expect(odd.tail.every((line) => line.length <= 200)).toBe(true)
  })

  it('learns how many sessions a server takes on one connection from its own signals only', () => {
    const open = (n: number) => `debug1: channel ${String(n)}: new session [client-session] (inactive timeout: 0)`
    const free = (n: number) => `debug1: channel ${String(n)}: free: client-session, nchannels 3`
    const drop = 'Received disconnect from UNKNOWN port 65535:11: '
    const at = (lines: readonly [string, number][]) =>
      lines.reduce((usage, [line, now]) => observe(usage, line, now), freshUsage())
    const sessions = (k: number): [string, number][] =>
      Array.from({ length: k }, (_, n): [string, number][] => [
        [open(2), n * 10_000],
        [free(2), n * 10_000 + 1000],
      ]).flat()
    for (const k of [1, 2, 5]) {
      expect(at([...sessions(k), [open(2), 90_000], [drop, 90_050]]).budget).toBe(k)
    }
    expect(at([...sessions(2), [open(2), 90_000], [drop, 99_000]]).budget).toBeNull()
    expect(at([...sessions(1), [drop, 3000]]).budget).toBe(1)
    expect(at([...sessions(1), [drop, 60_000]]).budget).toBeNull()
    expect(at([...sessions(1), [open(2), 20_000], ['channel 2: open failed: connect failed: ', 20_010]]).budget).toBe(1)
    expect(at([...sessions(3), ['debug1: Exit status -1', 31_000]]).budget).toBeNull()
  })
})
