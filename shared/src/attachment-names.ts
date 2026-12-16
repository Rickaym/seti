import { z } from 'zod'
import { extensionOf } from './files.js'

/** The longest name an attachment is stored under, its extension included. */
export const ATTACHMENT_NAME_MAX = 100

/** A name safe on any filesystem and in a shell: no folders, no leading dot, no odd characters. */
export function safeFileName(name: string, ext: string | null): string {
  const base = name.split(/[/\\]/).pop() ?? ''
  const clean = base
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[.-]+/, '')
  const known = extensionOf(clean)
  const stem = known === '' ? clean : clean.slice(0, clean.length - known.length - 1)
  const suffix = known === '' ? (ext ?? '') : known
  const trimmed = stem.endsWith('-') || stem.endsWith('.') ? stem.slice(0, -1) : stem
  const kept = (trimmed === '' ? 'file' : trimmed).slice(0, ATTACHMENT_NAME_MAX - suffix.length - 1)
  return suffix === '' ? kept : `${kept}.${suffix}`
}

/** Why a new name for an attachment is refused, or null when it can be used. */
export function attachmentNameProblem(name: string): string | null {
  if (name.trim() === '') {
    return 'Give the file a name'
  }
  if (/[/\\]/.test(name)) {
    return 'A name cannot hold / or \\'
  }
  if (/\p{Cc}/u.test(name)) {
    return 'A name cannot hold control characters'
  }
  if (name.length > ATTACHMENT_NAME_MAX) {
    return `Keep the name to ${String(ATTACHMENT_NAME_MAX)} characters`
  }
  return null
}

/** A name the user gave an attachment before sending it. */
export const attachmentName = z.string().superRefine((name, ctx) => {
  const problem = attachmentNameProblem(name)
  if (problem !== null) {
    ctx.addIssue({ code: 'custom', message: problem })
  }
})
