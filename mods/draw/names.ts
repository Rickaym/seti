import type { ModFilePlace } from '@seti/mod-api'

export const EXTENSION = '.excalidraw'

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
