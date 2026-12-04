import type * as Excalidraw from '@excalidraw/excalidraw'
import type { ExcalidrawElementSkeleton } from '@excalidraw/excalidraw/data/transform'
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { BinaryFileData, BinaryFiles } from '@excalidraw/excalidraw/types'
import type { Unsaved, UnsavedStore } from './drawing-doc.js'
import { exportName } from './names.js'
import { isSkeleton, type RawElement, type Scene } from './scene.js'

export type ExcalidrawLib = typeof Excalidraw

/** The drawing's elements as the canvas takes them: skeletons completed, full elements restored. */
export function canvasElements(lib: ExcalidrawLib, raw: readonly RawElement[]): ExcalidrawElement[] {
  const full = raw.filter((element) => !isSkeleton(element)) as unknown as ExcalidrawElement[]
  const skeletons = raw.filter(isSkeleton) as unknown as ExcalidrawElementSkeleton[]
  const built = skeletons.length === 0 ? [] : lib.convertToExcalidrawElements(skeletons, { regenerateIds: false })
  return [...lib.restoreElements(full, null), ...built]
}

export const canvasFiles = (scene: Scene) => scene.files as BinaryFiles

export const fileList = (files: BinaryFiles): BinaryFileData[] => Object.values(files)

/** The canvas as the file keeps it, with the file's own background and grid. */
export const sceneOf = (from: Scene, elements: readonly ExcalidrawElement[], files: BinaryFiles): Scene => ({
  ...from,
  elements,
  files,
})

/** The canvas as a PNG or SVG on the file's own background, as anyone outside Seti sees it. */
export async function exportPicture(lib: ExcalidrawLib, scene: Scene, kind: 'png' | 'svg'): Promise<Blob> {
  const elements = (scene.elements as unknown as ExcalidrawElement[]).filter((element) => !element.isDeleted)
  const appState = { exportBackground: true, viewBackgroundColor: scene.background, exportWithDarkMode: false }
  const files = canvasFiles(scene)
  if (kind === 'png') {
    return lib.exportToBlob({ elements, appState, files, mimeType: 'image/png', exportPadding: 16 })
  }
  const svg = await lib.exportToSvg({ elements, appState, files, exportPadding: 16 })
  return new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' })
}

/** Saves a picture of the drawing through the browser's download, named after the drawing. */
export function download(blob: Blob, name: string, kind: 'png' | 'svg'): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = exportName(name, kind)
  link.click()
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 1000)
}

/** This browser's unsaved work for one file, kept across reloads until a save lands. */
export function unsavedStore(name: string): UnsavedStore {
  const key = `seti.draw.unsaved.${name}`
  return {
    read: () => {
      try {
        const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
        const saved = typeof value === 'object' && value !== null ? (value as Partial<Unsaved>) : null
        return typeof saved?.text === 'string' ? { text: saved.text, baseHash: saved.baseHash ?? null } : null
      } catch {
        return null
      }
    },
    write: (unsaved) => {
      try {
        if (unsaved === null) {
          localStorage.removeItem(key)
        } else {
          localStorage.setItem(key, JSON.stringify(unsaved))
        }
      } catch {
        // A browser without room keeps unsaved work in memory only, until the next save.
      }
    },
  }
}

/** A small PNG of the drawing for the list, as a data URL; null when it cannot be drawn. */
export async function previewOf(lib: ExcalidrawLib, scene: Scene): Promise<string | null> {
  const elements = (scene.elements as unknown as ExcalidrawElement[]).filter((element) => !element.isDeleted)
  if (elements.length === 0) {
    return null
  }
  const appState = { exportBackground: true, viewBackgroundColor: scene.background, exportWithDarkMode: false }
  const blob = await lib.exportToBlob({
    elements,
    appState,
    files: canvasFiles(scene),
    mimeType: 'image/png',
    maxWidthOrHeight: 240,
    exportPadding: 8,
  })
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : null)
    }
    reader.onerror = () => {
      resolve(null)
    }
    reader.readAsDataURL(blob)
  })
}
