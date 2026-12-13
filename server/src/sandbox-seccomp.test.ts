import { describe, expect, it } from 'vitest'
import { hostNetworkFilter, withFilter } from './sandbox-seccomp.js'

const RET = 0x06
const RET_ALLOW = 0x7fff0000
const RET_EPERM = 0x00050001

/** Each instruction's code, jumps and constant. */
function decode(program: Buffer) {
  return Array.from({ length: program.length / 8 }, (_, i) => ({
    code: program.readUInt16LE(i * 8),
    jt: program.readUInt8(i * 8 + 2),
    k: program.readUInt32LE(i * 8 + 4),
  }))
}

interface Call {
  arch: number
  nr: number
  args?: readonly number[]
}

/** The field of the call an absolute load reads: the arch, the number or an argument's low half. */
function field(call: Call, offset: number): number {
  if (offset === 0) {
    return call.nr
  }
  return offset === 4 ? call.arch : (call.args?.[(offset - 16) / 8] ?? 0)
}

/** Whether a jump instruction holds for the accumulator. */
const holds = (code: number, acc: number, k: number) => (code === 0x15 ? acc === k : code === 0x35 && acc >= k)

/** Runs the filter for one call, as the kernel would, and returns its answer. */
function run(program: Buffer | null, call: Call): number {
  if (program === null) {
    throw new Error('no filter')
  }
  const insns = decode(program)
  let acc = 0
  for (let pc = 0; pc < insns.length; pc++) {
    const insn = insns[pc] ?? { code: RET, jt: 0, k: 0 }
    if (insn.code === RET) {
      return insn.k
    }
    if (insn.code === 0x20) {
      acc = field(call, insn.k)
    } else if (holds(insn.code, acc, insn.k)) {
      pc += insn.jt
    }
  }
  throw new Error('the program fell off its end')
}

const X86 = 0xc000003e
const I386 = 0x40000003
const AARCH64 = 0xc00000b7
const ARM = 0x40000028

describe('the open sandbox seccomp filter', () => {
  const x64 = hostNetworkFilter('x64')
  const arm64 = hostNetworkFilter('arm64')

  it('lets inet sockets of the default, TCP, UDP and ICMP protocols through, and refuses every other', () => {
    for (const [family, protocol] of [
      [2, 0],
      [2, 6],
      [2, 17],
      [2, 1],
      [10, 0],
      [10, 58],
    ] as const) {
      expect(run(x64, { arch: X86, nr: 41, args: [family, 1, protocol] })).toBe(RET_ALLOW)
      expect(run(arm64, { arch: AARCH64, nr: 198, args: [family, 1, protocol] })).toBe(RET_ALLOW)
    }
    for (const protocol of [262, 256, 132, 136, 255]) {
      expect(run(x64, { arch: X86, nr: 41, args: [2, 1, protocol] })).toBe(RET_EPERM)
      expect(run(x64, { arch: X86, nr: 41, args: [10, 1, protocol] })).toBe(RET_EPERM)
      expect(run(arm64, { arch: AARCH64, nr: 198, args: [2, 1, protocol] })).toBe(RET_EPERM)
    }
  })

  it('keeps unix and netlink sockets and refuses every other family', () => {
    for (const family of [1, 16]) {
      expect(run(x64, { arch: X86, nr: 41, args: [family, 1, 0] })).toBe(RET_ALLOW)
      expect(run(arm64, { arch: AARCH64, nr: 198, args: [family, 1, 0] })).toBe(RET_ALLOW)
    }
    for (const family of [17, 38, 40, 41, 42, 43, 24, 45]) {
      expect(run(x64, { arch: X86, nr: 41, args: [family, 1, 0] }), String(family)).toBe(RET_EPERM)
    }
  })

  it('refuses TCP_ULP and lets every other socket option through', () => {
    expect(run(x64, { arch: X86, nr: 54, args: [3, 6, 31] })).toBe(RET_EPERM)
    expect(run(x64, { arch: X86, nr: 54, args: [3, 6, 1] })).toBe(RET_ALLOW)
    expect(run(x64, { arch: X86, nr: 54, args: [3, 1, 31] })).toBe(RET_ALLOW)
    expect(run(arm64, { arch: AARCH64, nr: 208, args: [3, 6, 31] })).toBe(RET_EPERM)
  })

  it('refuses IP_LOCAL_PORT_RANGE and lets other IP options through', () => {
    expect(run(x64, { arch: X86, nr: 54, args: [3, 0, 51] })).toBe(RET_EPERM)
    expect(run(x64, { arch: X86, nr: 54, args: [3, 0, 1] })).toBe(RET_ALLOW)
    expect(run(arm64, { arch: AARCH64, nr: 208, args: [3, 0, 51] })).toBe(RET_EPERM)
  })

  it('refuses io_uring and x32, and lets listen, bind and other calls through', () => {
    for (const nr of [425, 426, 427, 0x40000000 | 50]) {
      expect(run(x64, { arch: X86, nr })).toBe(RET_EPERM)
    }
    for (const nr of [50, 49, 42]) {
      expect(run(x64, { arch: X86, nr })).toBe(RET_ALLOW)
    }
    expect(run(arm64, { arch: AARCH64, nr: 425 })).toBe(RET_EPERM)
    expect(run(arm64, { arch: AARCH64, nr: 201 })).toBe(RET_ALLOW)
  })

  it('applies the same to the 32-bit ABIs, socketcall included, and refuses an unknown one whole', () => {
    expect(run(x64, { arch: I386, nr: 425 })).toBe(RET_EPERM)
    expect(run(x64, { arch: I386, nr: 359, args: [2, 1, 262] })).toBe(RET_EPERM)
    expect(run(x64, { arch: I386, nr: 359, args: [2, 1, 6] })).toBe(RET_ALLOW)
    expect(run(x64, { arch: I386, nr: 102, args: [1] })).toBe(RET_EPERM)
    expect(run(x64, { arch: I386, nr: 102, args: [14] })).toBe(RET_EPERM)
    expect(run(x64, { arch: I386, nr: 102, args: [4] })).toBe(RET_ALLOW)
    expect(run(arm64, { arch: ARM, nr: 281, args: [2, 1, 256] })).toBe(RET_EPERM)
    expect(run(arm64, { arch: ARM, nr: 427 })).toBe(RET_EPERM)
    expect(run(x64, { arch: AARCH64, nr: 1 })).toBe(RET_EPERM)
    expect(run(arm64, { arch: X86, nr: 1 })).toBe(RET_EPERM)
  })

  it('has none for an architecture it does not know, and hands bwrap the filter on fd 3', () => {
    expect(hostNetworkFilter('ia32')).toBeNull()
    expect(withFilter(['/usr/bin/bwrap'], null)).toEqual(['/usr/bin/bwrap'])
    expect(withFilter(['/usr/bin/bwrap'], '/run/f.bpf')).toEqual([
      '/bin/sh',
      '-c',
      'exec 3<"$1"; shift; exec "$@"',
      'seti',
      '/run/f.bpf',
      '/usr/bin/bwrap',
      '--seccomp',
      '3',
    ])
  })
})
