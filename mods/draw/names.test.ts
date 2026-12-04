import { describe, expect, it } from 'vitest'
import { drawingPrompt, exportName, filePrompt, folderPath, nameOfPath } from './names.js'

describe('drawing names', () => {
  it('names exports after the drawing or the file', () => {
    expect(exportName('docs/arch.excalidraw', 'png')).toBe('arch.png')
    expect(exportName('Payments flow', 'svg')).toBe('Payments flow.svg')
    expect(exportName('.excalidraw', 'png')).toBe('drawing.png')
  })

  it('saves to a folder under docs/ with a plain file name, numbered when taken', () => {
    expect(folderPath('Payments: flow v2!')).toBe('docs/payments-flow-v2.excalidraw')
    expect(folderPath('***', 3)).toBe('docs/drawing-3.excalidraw')
    expect(nameOfPath('docs/arch.excalidraw')).toBe('arch')
  })
})

describe('the message that sends a drawing', () => {
  const place = { agent: 't1', root: 'cwd', path: 'docs/arch.excalidraw' }

  it('puts the note first, then the picture and the path of a file', () => {
    expect(filePrompt('  Build this  ', place, 'arch.png')).toBe(
      'Build this\n\nMy drawing `docs/arch.excalidraw` is attached as a picture: [arch.png]',
    )
    expect(filePrompt('', { ...place, root: 'workspace' }, 'arch.png')).toBe(
      'My drawing `docs/arch.excalidraw` in your workspace folder is attached as a picture: [arch.png]',
    )
  })

  it('names one of the user own drawings by its name', () => {
    expect(drawingPrompt('', 'Payments', 'Payments.png')).toBe(
      'My drawing "Payments" is attached as a picture: [Payments.png]',
    )
  })
})
