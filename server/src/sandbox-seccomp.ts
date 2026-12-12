import fs from 'node:fs'
import path from 'node:path'

/** A classic BPF instruction; a jump names the label it goes to when it holds. */
type Insn =
  | { op: 'ld'; offset: number }
  | { op: 'jeq' | 'jge'; k: number; to: string }
  | { op: 'ret'; k: number }
  | { op: 'label'; name: string }

/** The calls one architecture's numbers name: listen, and io_uring, which can listen for it. */
interface ArchCalls {
  arch: number
  listen: number
  uring: readonly number[]
  /** i386 reaches listen through socketcall as well, with SYS_LISTEN in its first argument. */
  socketcall?: number
  /** x86_64 ignores the x32 ABI's calls, which set this bit, by refusing them all. */
  x32Bit?: number
}

const URING = [425, 426, 427]
const X86_64: ArchCalls = { arch: 0xc000003e, listen: 50, uring: URING, x32Bit: 0x40000000 }
const I386: ArchCalls = { arch: 0x40000003, listen: 363, uring: URING, socketcall: 102 }
const AARCH64: ArchCalls = { arch: 0xc00000b7, listen: 201, uring: URING }
const ARM: ArchCalls = { arch: 0x40000028, listen: 284, uring: URING }

/** Each Node architecture's own calls and the 32-bit ones its kernel also runs. */
const ARCHES: Readonly<Partial<Record<NodeJS.Architecture, readonly ArchCalls[]>>> = {
  x64: [X86_64, I386],
  arm64: [AARCH64, ARM],
}

const SYS_LISTEN = 4
const EPERM = 1
const RET_ALLOW = 0x7fff0000
const RET_ERRNO = 0x00050000
const NR = 0
const ARCH = 4
const ARG0 = 16

function archBlock(calls: ArchCalls, index: number): Insn[] {
  const denied = [calls.listen, ...calls.uring].map((k): Insn => ({ op: 'jeq', k, to: 'deny' }))
  const x32: Insn[] = calls.x32Bit === undefined ? [] : [{ op: 'jge', k: calls.x32Bit, to: 'deny' }]
  const socketcall: Insn[] =
    calls.socketcall === undefined
      ? []
      : [
          { op: 'jeq', k: calls.socketcall, to: `socketcall-${String(index)}` },
          { op: 'ret', k: RET_ALLOW },
          { op: 'label', name: `socketcall-${String(index)}` },
          { op: 'ld', offset: ARG0 },
          { op: 'jeq', k: SYS_LISTEN, to: 'deny' },
        ]
  return [
    { op: 'label', name: `arch-${String(index)}` },
    { op: 'ld', offset: NR },
    ...x32,
    ...denied,
    ...socketcall,
    { op: 'ret', k: RET_ALLOW },
  ]
}

function program(arches: readonly ArchCalls[]): Insn[] {
  return [
    { op: 'ld', offset: ARCH },
    ...arches.map((calls, i): Insn => ({ op: 'jeq', k: calls.arch, to: `arch-${String(i)}` })),
    { op: 'ret', k: RET_ALLOW },
    ...arches.flatMap(archBlock),
    { op: 'label', name: 'deny' },
    { op: 'ret', k: RET_ERRNO | EPERM },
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
 * The seccomp filter of the open sandbox, or null on an architecture it does not know: listen(2)
 * fails with EPERM, so nothing in it serves a TCP port or a socket of this machine. Outbound
 * connections and UDP keep working. io_uring is refused too, since it can listen past the filter.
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
