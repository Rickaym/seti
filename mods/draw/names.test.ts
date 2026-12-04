import { describe, expect, it } from 'vitest'
import { exportName, folderPath, newDrawingPath, sendPrompt } from './names.js'

describe('drawing names', () => {
  const at = new Date(2026, 11, 4, 8, 5)

  it('names a new drawing by when it was made, under docs/', () => {
    expect(newDrawingPath(at)).toBe('docs/drawing-2026-12-04-0805.excalidraw')
    expect(newDrawingPath(at, 3)).toBe('docs/drawing-2026-12-04-0805-3.excalidraw')
  })

  it('names exports after the file', () => {
    expect(exportName('docs/arch.excalidraw', 'png')).toBe('arch.png')
    expect(exportName('Arch.Excalidraw', 'svg')).toBe('Arch.svg')
    expect(exportName('.excalidraw', 'png')).toBe('drawing.png')
  })
})

describe('the message that sends a drawing', () => {
  const place = { agent: 't1', root: 'cwd', path: 'docs/arch.excalidraw' }

  it('puts the note first, then the picture and the path from the working folder', () => {
    expect(sendPrompt('  Build this  ', place, 'arch.png')).toBe(
      'Build this\n\nMy drawing `docs/arch.excalidraw` is attached as a picture: [arch.png]',
    )
  })

  it('says which folder holds a drawing outside the working folder', () => {
    expect(sendPrompt('', { ...place, root: 'workspace' }, 'arch.png')).toBe(
      'My drawing `docs/arch.excalidraw` in your workspace folder is attached as a picture: [arch.png]',
    )
  })
})

describe('where a recovered drawing is saved', () => {
  it('goes under docs/ with a plain file name, numbered when taken', () => {
    expect(folderPath('Payments: flow v2!')).toBe('docs/payments-flow-v2.excalidraw')
    expect(folderPath('***', 3)).toBe('docs/drawing-3.excalidraw')
  })
})
