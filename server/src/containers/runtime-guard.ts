/** Capabilities a container never holds while it shares the network the agent's sandboxes use. */
export const SHARED_NET_DROPPED = ['CAP_NET_ADMIN', 'CAP_NET_RAW', 'CAP_SYS_ADMIN'] as const

/**
 * The runc front the engine runs every container through, as CommonJS for the node binary Seti
 * runs on. `create` and `run` edit the bundle's spec and `exec` its process file: a container in
 * the engine's own network namespace, which the agent shares, loses the capabilities that change
 * addresses, routes, filters or sniff loopback. Anything it cannot read refuses; runc never runs.
 */
export const RUNTIME_GUARD = `'use strict'
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const DROP = new Set(${JSON.stringify(SHARED_NET_DROPPED)})
const VALUED = new Set(['--root', '--log', '--log-format', '--criu'])
const [runc, ...args] = process.argv.slice(2)
let at = 0
while (at < args.length && args[at].startsWith('-')) at += VALUED.has(args[at]) ? 2 : 1
const command = args[at]
const rest = args.slice(at + 1)
const option = (names) => {
  for (let i = 0; i < rest.length; i++) {
    for (const name of names) {
      if (rest[i] === name) return rest[i + 1]
      if (rest[i].startsWith(name + '=')) return rest[i].slice(name.length + 1)
    }
  }
  return undefined
}
const own = fs.readlinkSync('/proc/self/ns/net')
const sharesNet = (spec) => {
  const net = ((spec.linux || {}).namespaces || []).find((ns) => ns.type === 'network')
  if (net === undefined) return true
  if (!net.path) return false
  try { return fs.readlinkSync(net.path) === own } catch { return true }
}
const strip = (caps) => {
  for (const set of Object.keys(caps || {})) caps[set] = (caps[set] || []).filter((cap) => !DROP.has(cap))
}
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
if (command === 'create' || command === 'run') {
  const file = (option(['--bundle', '-b']) || process.cwd()) + '/config.json'
  const spec = readJson(file)
  if (sharesNet(spec)) {
    strip((spec.process || {}).capabilities)
    fs.writeFileSync(file, JSON.stringify(spec))
  }
} else if (command === 'exec') {
  const file = option(['--process', '-p'])
  if (file === undefined || rest.some((arg) => arg === '-c' || arg.startsWith('--cap'))) {
    process.stderr.write('this engine runs exec only from a process file, without --cap\\n')
    process.exit(1)
  }
  const state = JSON.parse(execFileSync(runc, [...args.slice(0, at), 'state', rest[rest.length - 1]], { encoding: 'utf8' }))
  if (sharesNet(readJson(state.bundle + '/config.json'))) {
    const proc = readJson(file)
    strip(proc.capabilities)
    fs.writeFileSync(file, JSON.stringify(proc))
  }
}
`

/** The program dockerd runs as runc: the guard first for the commands that start a process. */
export const RUNTIME_WRAPPER = (paths: { node: string; guard: string; runc: string }) =>
  [
    '#!/bin/sh',
    'for a do',
    `  case "$a" in create|run|exec) ${paths.node} ${paths.guard} ${paths.runc} "$@" || exit 1; break ;; esac`,
    'done',
    `exec ${paths.runc} "$@"`,
  ].join('\n')
