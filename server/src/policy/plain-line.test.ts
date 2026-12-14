import { plainLine, withoutHidden } from '@seti/shared'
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

  it('drops tag characters, and joiners and selectors that shape no emoji, and says it did', () => {
    const tagged = `Invoice${String.fromCodePoint(0xe0049, 0xe0047)}`
    expect(withoutHidden(tagged)).toEqual({ text: 'Invoice', hid: true })
    expect(withoutHidden(`In${String.fromCodePoint(0x200d)}voice`)).toEqual({ text: 'Invoice', hid: true })
    expect(withoutHidden(`Invoice${String.fromCodePoint(0xfe0f)}`)).toEqual({ text: 'Invoice', hid: true })
    expect(withoutHidden(`Kanji${String.fromCodePoint(0xe0100)}`)).toEqual({ text: 'Kanji', hid: true })
  })

  it('keeps an emoji whole, its joiners and selectors included, and calls nothing hidden', () => {
    const family = String.fromCodePoint(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467)
    const heart = String.fromCodePoint(0x2764, 0xfe0f)
    const toned = String.fromCodePoint(0x1f469, 0x1f3fd, 0x200d, 0x1f4bb)
    const keycap = `1${String.fromCodePoint(0xfe0f, 0x20e3)}`
    const text = `Launch ${family} ${heart} ${toned} ${keycap}`
    expect(withoutHidden(text)).toEqual({ text, hid: false })
  })

  it('caps the length, ending a cut line in an ellipsis', () => {
    expect(plainLine('a'.repeat(80))).toBe('a'.repeat(80))
    expect(plainLine('a'.repeat(81))).toBe(`${'a'.repeat(77)}...`)
    expect(plainLine('Quarterly planning review', 12)).toBe('Quarterly...')
    expect(plainLine(`  ${ZERO_WIDTH}  `)).toBe('')
  })
})
