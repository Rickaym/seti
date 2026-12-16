import { describe, expect, it } from 'vitest'
import { checkInstalled, DEFAULT_FACE, faceKey, faceStack, familyName, parseFace, quoted } from './terminal-face'

/** Widths as a page would measure them when `installed` fonts exist, each with its own widths. */
function fakeMeasure(installed: Record<string, (text: string) => number>) {
  return (font: string, text: string) => {
    const family = Object.keys(installed).find((name) => font.includes(quoted(name)))
    const generic = font.endsWith('serif') ? 9 : 7
    return (family === undefined ? (each: string) => each.length * generic : installed[family])?.(text) ?? 0
  }
}

describe('parseFace', () => {
  it('reads a bundled font, an installed family, and falls back to the default', () => {
    expect(faceKey(parseFace('fira-code'))).toBe('fira-code')
    expect(parseFace('installed:Hack')).toEqual({ kind: 'installed', family: 'Hack' })
    expect(parseFace('comic-sans')).toBe(DEFAULT_FACE)
    expect(parseFace('installed:   ')).toBe(DEFAULT_FACE)
    expect(parseFace(null)).toBe(DEFAULT_FACE)
  })
})

describe('faceStack', () => {
  it("leaves the default to the page's mono and puts the symbols after any other choice", () => {
    expect(faceStack(DEFAULT_FACE)).toBeNull()
    expect(faceStack(parseFace('ibm-plex-mono'))).toBe(`"IBM Plex Mono", 'Seti Emoji', 'Seti Symbols', monospace`)
    expect(faceStack({ kind: 'installed', family: 'My "Mono"' })).toBe(
      `"My \\"Mono\\"", 'Seti Emoji', 'Seti Symbols', monospace`,
    )
  })
})

describe('familyName', () => {
  it('trims a family and refuses an empty, long or control-character one', () => {
    expect(familyName('  Hack ')).toBe('Hack')
    expect(familyName('')).toBeNull()
    expect(familyName('x'.repeat(101))).toBeNull()
    expect(familyName('Hack\nMono')).toBeNull()
  })
})

describe('checkInstalled', () => {
  it('reports a family that draws as both fallbacks as missing', () => {
    expect(checkInstalled('Nowhere Mono', fakeMeasure({}))).toBe('missing')
  })

  it("finds a family that matches the platform's monospace but not its serif", () => {
    const sameAsMonospace = (text: string) => text.length * 7
    expect(checkInstalled('System Mono', fakeMeasure({ 'System Mono': sameAsMonospace }))).toBe('ok')
  })

  it('refuses a family whose letters differ in width', () => {
    const proportional = (text: string) => text.length * 11 - (text.match(/i/gu)?.length ?? 0) * 8
    expect(checkInstalled('Sans', fakeMeasure({ Sans: proportional }))).toBe('proportional')
  })
})
