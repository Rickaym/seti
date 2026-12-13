import fs from 'node:fs'
import path from 'node:path'

/** A classic BPF instruction; a jump names the label it goes to when it holds. */
type Insn =
  | { op: 'ld'; offset: number }
  | { op: 'jeq' | 'jge'; k: number; to: string }
  | { op: 'ret'; k: number }
  | { op: 'label'; name: string }

/** The calls of one architecture the filter reads: io_uring, socket and setsockopt. */
interface ArchCalls {
  arch: number
  uring: readonly number[]
  socket: number
  setsockopt: number
  /** i386 also reaches socket and setsockopt through socketcall, its arguments behind a pointer. */
  socketcall?: number
  /** x86_64 refuses every call of the x32 ABI, which sets this bit. */
  x32Bit?: number
}

const URING = [425, 426, 427]
const X86_64: ArchCalls = { arch: 0xc000003e, uring: URING, socket: 41, setsockopt: 54, x32Bit: 0x40000000 }
const I386: ArchCalls = { arch: 0x40000003, uring: URING, socket: 359, setsockopt: 366, socketcall: 102 }
const AARCH64: ArchCalls = { arch: 0xc00000b7, uring: URING, socket: 198, setsockopt: 208 }
const ARM: ArchCalls = { arch: 0x40000028, uring: URING, socket: 281, setsockopt: 294 }

/** Each Node architecture's own calls and the 32-bit ones its kernel also runs. */
const ARCHES: Readonly<Partial<Record<NodeJS.Architecture, readonly ArchCalls[]>>> = {
  x64: [X86_64, I386],
  arm64: [AARCH64, ARM],
}

const EPERM = 1
const RET_ALLOW = 0x7fff0000
const RET_ERRNO = 0x00050000
const NR = 0
const ARCH = 4
const ARG0 = 16
const ARG1 = 24
const ARG2 = 32

const AF_INET = 2
const AF_INET6 = 10
/** The families an agent on Host network may open besides inet: unix and netlink; no other. */
const OTHER_FAMILIES = [1, 16]
/** The protocols an inet socket may name: the default, TCP, UDP and ICMP; MPTCP, SMC and SCTP not. */
const INET_PROTOCOLS = [0, 6, 17, 1, 58]
const SOL_IP = 0
const SOL_TCP = 6
/** IP_LOCAL_PORT_RANGE narrows the ephemeral range one socket draws from, to a guarded port. */
const IP_LOCAL_PORT_RANGE = 51
/** TCP_ULP turns a TCP socket into another kind, such as SMC, which Landlock does not see. */
const TCP_ULP = 31
const SYS_SOCKET = 1
const SYS_SETSOCKOPT = 14

/** socket(2): unix and netlink sockets, and inet ones of the allowed protocols; no other family. */
function socketCheck(index: number): Insn[] {
  const inet = `inet-${String(index)}`
  return [
    { op: 'label', name: `socket-${String(index)}` },
    { op: 'ld', offset: ARG0 },
    { op: 'jeq', k: AF_INET, to: inet },
    { op: 'jeq', k: AF_INET6, to: inet },
    ...OTHER_FAMILIES.map((k): Insn => ({ op: 'jeq', k, to: 'allow' })),
    { op: 'ret', k: RET_ERRNO | EPERM },
    { op: 'label', name: inet },
    { op: 'ld', offset: ARG2 },
    ...INET_PROTOCOLS.map((k): Insn => ({ op: 'jeq', k, to: 'allow' })),
    { op: 'ret', k: RET_ERRNO | EPERM },
  ]
}

/** setsockopt(2): TCP_ULP at SOL_TCP and IP_LOCAL_PORT_RANGE at SOL_IP are refused. */
function setsockoptCheck(index: number): Insn[] {
  const tcp = `tcp-${String(index)}`
  const ip = `ip-${String(index)}`
  return [
    { op: 'label', name: `setsockopt-${String(index)}` },
    { op: 'ld', offset: ARG1 },
    { op: 'jeq', k: SOL_TCP, to: tcp },
    { op: 'jeq', k: SOL_IP, to: ip },
    { op: 'ret', k: RET_ALLOW },
    { op: 'label', name: tcp },
    { op: 'ld', offset: ARG2 },
    { op: 'jeq', k: TCP_ULP, to: 'deny' },
    { op: 'ret', k: RET_ALLOW },
    { op: 'label', name: ip },
    { op: 'ld', offset: ARG2 },
    { op: 'jeq', k: IP_LOCAL_PORT_RANGE, to: 'deny' },
    { op: 'ret', k: RET_ALLOW },
  ]
}

/** i386's socketcall hides socket's and setsockopt's arguments, so those two are refused. */
const socketcallCheck = (index: number): Insn[] => [
  { op: 'label', name: `socketcall-${String(index)}` },
  { op: 'ld', offset: ARG0 },
  { op: 'jeq', k: SYS_SOCKET, to: 'deny' },
  { op: 'jeq', k: SYS_SETSOCKOPT, to: 'deny' },
  { op: 'ret', k: RET_ALLOW },
]

function archBlock(calls: ArchCalls, index: number): Insn[] {
  const at = (name: string) => `${name}-${String(index)}`
  const x32: Insn[] = calls.x32Bit === undefined ? [] : [{ op: 'jge', k: calls.x32Bit, to: 'deny' }]
  const socketcall: Insn[] =
    calls.socketcall === undefined ? [] : [{ op: 'jeq', k: calls.socketcall, to: at('socketcall') }]
  return [
    { op: 'label', name: `arch-${String(index)}` },
    { op: 'ld', offset: NR },
    ...x32,
    ...calls.uring.map((k): Insn => ({ op: 'jeq', k, to: 'deny' })),
    { op: 'jeq', k: calls.socket, to: at('socket') },
    { op: 'jeq', k: calls.setsockopt, to: at('setsockopt') },
    ...socketcall,
    { op: 'ret', k: RET_ALLOW },
    ...socketCheck(index),
    ...setsockoptCheck(index),
    ...(calls.socketcall === undefined ? [] : socketcallCheck(index)),
  ]
}

/** An architecture the filter does not know gets EPERM for every call. */
function program(arches: readonly ArchCalls[]): Insn[] {
  return [
    { op: 'ld', offset: ARCH },
    ...arches.map((calls, i): Insn => ({ op: 'jeq', k: calls.arch, to: `arch-${String(i)}` })),
    { op: 'ret', k: RET_ERRNO | EPERM },
    ...arches.flatMap(archBlock),
    { op: 'label', name: 'deny' },
    { op: 'ret', k: RET_ERRNO | EPERM },
    { op: 'label', name: 'allow' },
    { op: 'ret', k: RET_ALLOW },
  ]
}

const CODES = { ld: 0x20, jeq: 0x15, jge: 0x35, ret: 0x06 } as const

/** The program as the kernel reads it: eight bytes per instruction, jumps resolved forward. */
function assemble(insns: readonly Insn[]): Buffer {
  const placed = insns.filter((insn) => insn.op !== 'label')
  const at = new Map<string, number>()
  let index = 0
  for (const insn of insns) {
    if (insn.op === 'label') {
      at.set(insn.name, index)
    } else {
      index += 1
    }
  }
  const out = Buffer.alloc(placed.length * 8)
  placed.forEach((insn, i) => {
    const jump = insn.op === 'jeq' || insn.op === 'jge' ? (at.get(insn.to) ?? -1) - i - 1 : 0
    if (jump < 0 || jump > 255) {
      throw new Error('the seccomp program has a jump out of range')
    }
    out.writeUInt16LE(CODES[insn.op], i * 8)
    out.writeUInt8(jump, i * 8 + 2)
    out.writeUInt8(0, i * 8 + 3)
    out.writeUInt32LE(insn.op === 'ld' ? insn.offset : insn.k, i * 8 + 4)
  })
  return out
}

/**
 * The seccomp filter of the open sandbox, or null on an architecture it does not know. Landlock
 * (sandbox-landlock.ts) keeps TCP ports from the agent but sees only TCP sockets, so this filter
 * refuses, with EPERM, inet sockets of any other protocol (MPTCP, SMC, SCTP), every family but
 * inet, unix and netlink, TCP_ULP, IP_LOCAL_PORT_RANGE, io_uring, and every call of an ABI it
 * does not name.
 */
export function hostNetworkFilter(arch: NodeJS.Architecture = process.arch): Buffer | null {
  const arches = ARCHES[arch]
  return arches === undefined ? null : assemble(program(arches))
}

/** Opens the filter file on fd 3 for bwrap; the script is fixed and every path is an argument. */
const FD_SCRIPT = 'exec 3<"$1"; shift; exec "$@"'

/** The command that starts bwrap, with the filter on fd 3 and `--seccomp 3` when there is one. */
export const withFilter = (entry: readonly string[], filter: string | null): string[] =>
  filter === null ? [...entry] : ['/bin/sh', '-c', FD_SCRIPT, 'seti', filter, ...entry, '--seccomp', '3']

/** The filter file a sandbox on this network starts with: none on its own network. */
export const sandboxFilter = (network: 'own' | 'host', runDir: string): string | null =>
  network === 'host' ? hostNetworkFilterFile(runDir) : null

/** Writes the filter once, owner-only, for bwrap to read; the path it is at. */
function hostNetworkFilterFile(runDir: string): string {
  const filter = hostNetworkFilter()
  if (filter === null) {
    throw new Error(`Host network needs a seccomp filter, which Seti has none of for ${process.arch}`)
  }
  const file = path.join(runDir, `host-network-${process.arch}.bpf`)
  const current = fs.existsSync(file) ? fs.readFileSync(file) : null
  if (current?.equals(filter) !== true) {
    fs.mkdirSync(runDir, { recursive: true, mode: 0o700 })
    const temporary = `${file}.${String(process.pid)}`
    fs.writeFileSync(temporary, filter, { mode: 0o600 })
    fs.renameSync(temporary, file)
  }
  return file
}
