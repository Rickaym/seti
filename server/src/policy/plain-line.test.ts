import { plainLine } from '@seti/shared'
import { describe, expect, it } from 'vitest'

const ZERO_WIDTH = String.fromCodePoint(0x200b)
const RIGHT_TO_LEFT_OVERRIDE = String.fromCodePoint(0x202e)
const RIGHT_TO_LEFT_MARK = String.fromCodePoint(0x200f)
const ISOLATE = String.fromCodePoint(0x2067)
const POP_ISOLATE = String.fromCodePoint(0x2069)
const BELL = String.fromCodePoint(7)
const LINE_SEPARATOR = String.fromCodePoint(0x2028)

describe('plainLine', () => {
  it('drops hidden and zero-width characters', () => {
    expect(plainLine(`Stand${ZERO_WIDTH}up`)).toBe('Standup')
    expect(plainLine(`Soft${String.fromCodePoint(0xad)}hyphen`)).toBe('Softhyphen')
  })

  it('drops right-to-left marks, overrides and isolates', () => {
    expect(plainLine(`Invoice ${RIGHT_TO_LEFT_OVERRIDE}fdp.exe`)).toBe('Invoice fdp.exe')
    expect(plainLine(`${RIGHT_TO_LEFT_MARK}Sync${ISOLATE} with ${POP_ISOLATE}Ana`)).toBe('Sync with Ana')
  })

  it('puts line breaks, tabs, controls and line separators on one line', () => {
    expect(plainLine('Planning\n\nwith\tthe team\r\n')).toBe('Planning with the team')
    expect(plainLine(`One${BELL}two${LINE_SEPARATOR}three`)).toBe('One two three')
  })

  it('caps the length, ending a cut line in an ellipsis', () => {
    expect(plainLine('a'.repeat(80))).toBe('a'.repeat(80))
    expect(plainLine('a'.repeat(81))).toBe(`${'a'.repeat(77)}...`)
    expect(plainLine('Quarterly planning review', 12)).toBe('Quarterly...')
    expect(plainLine(`  ${ZERO_WIDTH}  `)).toBe('')
  })
})
