import type { ModFilePlace } from '@seti/mod-api'

const EXTENSION = '.excalidraw'

/** The name of a picture exported from a drawing named `name`, or from the file at a path. */
export function exportName(name: string, extension: 'png' | 'svg'): string {
  const base = name.slice(name.lastIndexOf('/') + 1)
  const stem = base.toLowerCase().endsWith(EXTENSION) ? base.slice(0, -EXTENSION.length) : base
  return `${stem.trim() === '' ? 'drawing' : stem}.${extension}`
}

/** A file name from a drawing's name: lowercase words joined by -, as docs/ names go. */
function fileStem(name: string): string {
  const words = name
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '')
  return words.length === 0 ? 'drawing' : words.join('-')
}

/** Where Save to folder puts a drawing: docs/<name>.excalidraw, then -2, -3 when that is taken. */
export function folderPath(name: string, attempt = 1): string {
  const suffix = attempt > 1 ? `-${String(attempt)}` : ''
  return `docs/${fileStem(name)}${suffix}${EXTENSION}`
}

/** A file's name without its folder or extension, as a drawing's name. */
export function nameOfPath(path: string): string {
  const base = path.slice(path.lastIndexOf('/') + 1)
  return base.toLowerCase().endsWith(EXTENSION) ? base.slice(0, -EXTENSION.length) : base
}

/** The drawing's file as the agent finds it from its working folder. */
function whereFor({ root, path }: ModFilePlace): string {
  if (root === 'cwd') {
    return `\`${path}\``
  }
  return root === 'workspace' ? `\`${path}\` in your workspace folder` : `\`${path}\` in the ${root} folder`
}

const withNote = (note: string, about: string) => {
  const text = note.trim()
  return text === '' ? about : `${text}\n\n${about}`
}

/** The message that carries a drawing file: the note, then the picture's token and the source. */
export const filePrompt = (note: string, place: ModFilePlace, picture: string) =>
  withNote(note, `My drawing ${whereFor(place)} is attached as a picture: [${picture}]`)

/** The message that carries one of the user's own drawings, which no agent can open otherwise. */
export const drawingPrompt = (note: string, name: string, picture: string) =>
  withNote(note, `My drawing "${name}" is attached as a picture: [${picture}]`)
