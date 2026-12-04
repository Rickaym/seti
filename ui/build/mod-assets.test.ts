import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { assetPath, libraryPattern, modBuildNeeds } from './mod-assets'

const made: string[] = []

function modsDir(packages: Record<string, object>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-mod-assets-'))
  made.push(dir)
  for (const [mod, pkg] of Object.entries(packages)) {
    fs.mkdirSync(path.join(dir, mod, 'fonts'), { recursive: true })
    fs.writeFileSync(path.join(dir, mod, 'package.json'), JSON.stringify(pkg))
  }
  return dir
}

afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe("bundled mods' build needs", () => {
  it('reads asset folders and on-demand libraries from each package.json', () => {
    const dir = modsDir({
      draw: { seti: { assets: { fonts: 'fonts' }, onDemand: ['@excalidraw/excalidraw'] } },
      previews: { seti: { onDemand: ['mermaid'] } },
      plain: {},
    })
    expect(modBuildNeeds(dir)).toEqual({
      assets: [{ mod: 'draw', name: 'fonts', dir: path.join(dir, 'draw', 'fonts') }],
      onDemand: ['@excalidraw/excalidraw', 'mermaid'],
    })
  })

  it.each([{ fonts: '../elsewhere' }, { 'Bad Name': 'fonts' }])('refuses the asset folder %o', (assets) => {
    expect(() => modBuildNeeds(modsDir({ draw: { seti: { assets } } }))).toThrow('a plain name for a folder inside')
  })

  it('serves each folder under its fixed path', () => {
    expect(assetPath({ mod: 'draw', name: 'fonts', dir: '/x' }, 'Virgil/Virgil.woff2')).toBe(
      'mod-assets/draw/fonts/Virgil/Virgil.woff2',
    )
  })
})

describe('on-demand libraries', () => {
  const pattern = libraryPattern(['mermaid', '@excalidraw/excalidraw'])

  it.each([
    '/repo/node_modules/mermaid/dist/mermaid.js',
    '/repo/node_modules/.pnpm/mermaid@12.3.0/node_modules/mermaid/dist/a.js',
    '/repo/node_modules/.pnpm/@excalidraw+excalidraw@0.18.1/node_modules/@excalidraw/excalidraw/dist/prod/index.js',
    'C:\\repo\\node_modules\\@excalidraw\\excalidraw\\index.js',
  ])('matches %s', (file) => {
    expect(pattern.test(file)).toBe(true)
  })

  it.each([
    '/repo/node_modules/mermaid-lite/index.js',
    '/repo/node_modules/@excalidraw/other/index.js',
    '/repo/src/mermaid/x.ts',
  ])('leaves %s', (file) => {
    expect(pattern.test(file)).toBe(false)
  })
})
