import type { ModFilePlace } from '@seti/mod-api'

const EXTENSION = '.excalidraw'

const two = (n: number) => String(n).padStart(2, '0')

/** Where New drawing puts a drawing: docs/drawing-<date>-<time>, then -2, -3 when that is taken. */
export function newDrawingPath(at: Date, attempt = 1): string {
  const date = `${String(at.getFullYear())}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
  const stem = `docs/drawing-${date}-${two(at.getHours())}${two(at.getMinutes())}`
  const suffix = attempt > 1 ? `-${String(attempt)}` : ''
  return `${stem}${suffix}${EXTENSION}`
}

/** The name of a picture exported from the drawing at `path`, such as arch.png. */
export function exportName(path: string, extension: 'png' | 'svg'): string {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const stem = name.toLowerCase().endsWith(EXTENSION) ? name.slice(0, -EXTENSION.length) : name
  return `${stem === '' ? 'drawing' : stem}.${extension}`
}

/** The drawing's file as the agent finds it from its working folder. */
function whereFor({ root, path }: ModFilePlace): string {
  if (root === 'cwd') {
    return `\`${path}\``
  }
  return root === 'workspace' ? `\`${path}\` in your workspace folder` : `\`${path}\` in the ${root} folder`
}

/** The message that carries a drawing: the user's note, then the picture's token and the source. */
export function sendPrompt(note: string, place: ModFilePlace, picture: string): string {
  const about = `My drawing ${whereFor(place)} is attached as a picture: [${picture}]`
  const text = note.trim()
  return text === '' ? about : `${text}\n\n${about}`
}

/** A file name from a drawing's name: lowercase words joined by -, as docs/ names go. */
function fileStem(name: string): string {
  const words = name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '')
  return words.length === 0 ? 'drawing' : words.join('-')
}

/** Where a recovered drawing is saved: docs/<name>.excalidraw, then -2, -3 when that is taken. */
export function folderPath(name: string, attempt = 1): string {
  const suffix = attempt > 1 ? `-${String(attempt)}` : ''
  return `docs/${fileStem(name)}${suffix}${EXTENSION}`
}
