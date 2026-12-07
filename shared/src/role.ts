import { clip } from './clip.js'

const SUMMARY_CHARS = 100

const firstLine = (body: string) =>
  body
    .split('\n')
    .map((part) => part.replace(/^\s*(?:#+|[-*])\s*/, '').trim())
    .find((part) => part !== '')

/** How other agents see a role pack: its first line, led by the pack's name unless it already is. */
export function roleLabel(name: string, body: string, max = SUMMARY_CHARS): string {
  const line = firstLine(body)
  if (line === undefined) {
    return clip(name, max)
  }
  return clip(line.toLowerCase().startsWith(name.toLowerCase()) ? line : `${name}: ${line}`, max)
}
