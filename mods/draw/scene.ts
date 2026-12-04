/** One element as the file holds it; Excalidraw checks and completes the fields as it loads. */
export type RawElement = Readonly<Record<string, unknown>> & { readonly type: string }

/** What a drawing file holds: its elements, the settings kept with it, and its pictures. */
export interface Scene {
  elements: readonly RawElement[]
  /** The file's background colour, which exports use; the canvas itself follows Seti's theme. */
  background: string
  gridSize: number | null
  files: Readonly<Record<string, unknown>>
}

export type Parsed = { ok: true; scene: Scene } | { ok: false; reason: string }

export const DEFAULT_BACKGROUND = '#ffffff'

const EMPTY: Scene = { elements: [], background: DEFAULT_BACKGROUND, gridSize: null, files: {} }

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isElement = (value: unknown): value is RawElement => isObject(value) && typeof value.type === 'string'

/** Reads a drawing file: empty is an empty drawing, and anything not a drawing says why. */
export function parseScene(text: string): Parsed {
  if (text.trim() === '') {
    return { ok: true, scene: EMPTY }
  }
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (e) {
    return { ok: false, reason: `It is not valid JSON: ${e instanceof Error ? e.message : String(e)}` }
  }
  if (!isObject(value)) {
    return { ok: false, reason: 'It holds no drawing object' }
  }
  if (value.type !== undefined && value.type !== 'excalidraw') {
    return { ok: false, reason: `It is of type ${JSON.stringify(value.type)}, not an Excalidraw drawing` }
  }
  if (!Array.isArray(value.elements)) {
    return { ok: false, reason: 'It has no elements list' }
  }
  const appState = isObject(value.appState) ? value.appState : {}
  return {
    ok: true,
    scene: {
      elements: value.elements.filter(isElement),
      background: typeof appState.viewBackgroundColor === 'string' ? appState.viewBackgroundColor : DEFAULT_BACKGROUND,
      gridSize: typeof appState.gridSize === 'number' ? appState.gridSize : null,
      files: isObject(value.files) ? value.files : {},
    },
  }
}

/** An element an agent wrote in short, which the canvas completes: it has no version or seed. */
export const isSkeleton = (element: RawElement) =>
  typeof element.version !== 'number' || typeof element.seed !== 'number'

/** The pictures the drawing still shows, so a deleted image leaves the file too. */
function filesInUse(elements: readonly RawElement[], files: Readonly<Record<string, unknown>>) {
  const used = new Set(elements.map((element) => element.fileId).filter((id) => typeof id === 'string'))
  return Object.fromEntries(Object.entries(files).filter(([id]) => used.has(id)))
}

/** The file's text in Excalidraw's format, without deleted elements or view state. */
export function serializeScene(scene: Scene): string {
  const elements = scene.elements.filter((element) => element.isDeleted !== true)
  const appState = {
    viewBackgroundColor: scene.background,
    ...(scene.gridSize === null ? {} : { gridSize: scene.gridSize }),
  }
  const file = {
    type: 'excalidraw',
    version: 2,
    source: 'seti',
    elements,
    appState,
    files: filesInUse(elements, scene.files),
  }
  return `${JSON.stringify(file, null, 2)}\n`
}

/** An empty drawing as a new file holds it. */
export const emptyDrawing = () => serializeScene(EMPTY)
