import fs from 'node:fs'
import path from 'node:path'

/** The release version the root package.json in `dir` states, such as 0.2.0; null without one. */
export function productVersionOf(dir: string): string | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
    const version: unknown = typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'version') : null
    return typeof version === 'string' ? version : null
  } catch {
    return null
  }
}
