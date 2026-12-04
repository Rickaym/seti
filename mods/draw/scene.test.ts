import { describe, expect, it } from 'vitest'
import { emptyDrawing, isSkeleton, parseScene, serializeScene, type Scene } from './scene.js'

const rectangle = { type: 'rectangle', id: 'a', x: 0, y: 0, width: 10, height: 10, version: 3, seed: 7 }

describe('reading a drawing file', () => {
  it('reads an empty file as an empty drawing', () => {
    expect(parseScene('')).toEqual({
      ok: true,
      scene: { elements: [], background: '#ffffff', gridSize: null, files: {} },
    })
  })

  it('keeps the elements, background, grid and pictures', () => {
    const text = JSON.stringify({
      type: 'excalidraw',
      elements: [rectangle, 'junk', { id: 'no type' }],
      appState: { viewBackgroundColor: '#fafafa', gridSize: 20, zoom: { value: 2 } },
      files: { f1: { id: 'f1' } },
    })
    const parsed = parseScene(text)
    expect(parsed).toEqual({
      ok: true,
      scene: { elements: [rectangle], background: '#fafafa', gridSize: 20, files: { f1: { id: 'f1' } } },
    })
  })

  it.each([
    ['{', 'It is not valid JSON'],
    ['[]', 'It holds no drawing object'],
    ['{"type":"excalidrawlib","elements":[]}', 'It is of type "excalidrawlib", not an Excalidraw drawing'],
    ['{"type":"excalidraw"}', 'It has no elements list'],
  ])('says why %s is not a drawing', (text, reason) => {
    const parsed = parseScene(text)
    expect(parsed.ok).toBe(false)
    expect(parsed.ok ? '' : parsed.reason).toContain(reason)
  })
})

describe('writing a drawing file', () => {
  const scene: Scene = {
    elements: [
      rectangle,
      { ...rectangle, id: 'gone', isDeleted: true },
      { type: 'image', fileId: 'f1', version: 1, seed: 1 },
    ],
    background: '#ffffff',
    gridSize: null,
    files: { f1: { id: 'f1' }, f2: { id: 'f2' } },
  }

  it('drops deleted elements, pictures no element shows and view state', () => {
    const file = JSON.parse(serializeScene(scene)) as Record<string, unknown>
    expect(file).toEqual({
      type: 'excalidraw',
      version: 2,
      source: 'seti',
      elements: [rectangle, { type: 'image', fileId: 'f1', version: 1, seed: 1 }],
      appState: { viewBackgroundColor: '#ffffff' },
      files: { f1: { id: 'f1' } },
    })
  })

  it('reads back what it writes', () => {
    const text = serializeScene({ ...scene, gridSize: 20 })
    const again = parseScene(text)
    expect(again.ok && serializeScene(again.scene)).toBe(text)
  })

  it('writes a new drawing that reads as empty', () => {
    expect(parseScene(emptyDrawing())).toEqual(parseScene(''))
  })
})

describe('skeletons', () => {
  it('takes an element without a version or seed as one the canvas completes', () => {
    expect(isSkeleton(rectangle)).toBe(false)
    expect(isSkeleton({ type: 'rectangle', x: 0, y: 0, label: { text: 'API' } })).toBe(true)
    expect(isSkeleton({ type: 'arrow', version: 2 })).toBe(true)
  })
})
