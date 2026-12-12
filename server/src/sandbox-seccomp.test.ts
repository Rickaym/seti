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
  arg0?: number
}

/** The field of the call an absolute load reads: the arch, the number or the first argument. */
const field = (call: Call, offset: number) =>
  new Map([
    [0, call.nr],
    [4, call.arch],
  ]).get(offset) ??
  call.arg0 ??
  0

/** Whether a jump instruction holds for the accumulator. */
const holds = (code: number, acc: number, k: number) => (code === 0x15 ? acc === k : code === 0x35 && acc >= k)

/** Runs the filter for one call, as the kernel would, and returns its answer. */
function run(program: Buffer, call: Call): number {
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

describe('the open sandbox seccomp filter', () => {
  const x64 = hostNetworkFilter('x64')
  const arm64 = hostNetworkFilter('arm64')

  it('refuses listen and io_uring with EPERM and lets every other call through', () => {
    if (x64 === null || arm64 === null) {
      throw new Error('no filter')
    }
    const x86 = 0xc000003e
    expect(run(x64, { arch: x86, nr: 50 })).toBe(RET_EPERM)
    expect(run(x64, { arch: x86, nr: 425 })).toBe(RET_EPERM)
    expect(run(x64, { arch: x86, nr: 49 })).toBe(RET_ALLOW)
    expect(run(x64, { arch: x86, nr: 42 })).toBe(RET_ALLOW)
    expect(run(x64, { arch: x86, nr: 0x40000000 | 50 })).toBe(RET_EPERM)
    expect(run(arm64, { arch: 0xc00000b7, nr: 201 })).toBe(RET_EPERM)
    expect(run(arm64, { arch: 0xc00000b7, nr: 200 })).toBe(RET_ALLOW)
  })

  it("refuses the 32-bit calls too, socketcall's listen included", () => {
    if (x64 === null || arm64 === null) {
      throw new Error('no filter')
    }
    const i386 = 0x40000003
    expect(run(x64, { arch: i386, nr: 363 })).toBe(RET_EPERM)
    expect(run(x64, { arch: i386, nr: 102, arg0: 4 })).toBe(RET_EPERM)
    expect(run(x64, { arch: i386, nr: 102, arg0: 3 })).toBe(RET_ALLOW)
    expect(run(arm64, { arch: 0x40000028, nr: 284 })).toBe(RET_EPERM)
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
