import { settings } from './settings.js'

const MEGABYTE = 1024 * 1024

export function refuseLarge(request) {
  const size = Number(request.headers['content-length'] ?? 0)
  if (size > settings.upload.maxMegabytes * MEGABYTE) {
    return { status: 413, body: { error: 'file_too_large' } }
  }
  return null
}
