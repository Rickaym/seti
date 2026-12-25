import { isRecord } from '@seti/shared'
import { cappedBytes } from '../gmail/http.js'
import { HttpError } from '../http.js'
import { safeName } from '../workspace/download.js'

export const fileId = /^F[A-Z0-9]{8,20}$/
const MAX_BYTES = 25 * 1024 * 1024
const PRIVATE = /^https:\/\/files\.slack\.com\/files-pri\/T[A-Z0-9]{8,20}-(F[A-Z0-9]{8,20})\/download\/([^/?#\\\s]+)$/

export interface SlackFile {
  id: string
  name: string
  size: number
  url: string
}

// Accept only Slack's authenticated download endpoint for this exact hosted file.
function downloadUrl(url: unknown, id: string): url is string {
  if (typeof url !== 'string' || url.length > 2048) {
    return false
  }
  const match = PRIVATE.exec(url)
  if (match?.[1] !== id || match[2] === undefined) {
    return false
  }
  try {
    const leaf = decodeURIComponent(match[2])
    return leaf !== '.' && leaf !== '..' && !/[/%\\\p{C}]/u.test(leaf)
  } catch {
    return false
  }
}

function hosted(raw: unknown, token: string): SlackFile[] {
  if (
    !isRecord(raw) ||
    raw.mode !== 'hosted' ||
    raw.is_external !== false ||
    typeof raw.id !== 'string' ||
    !fileId.test(raw.id) ||
    !downloadUrl(raw.url_private_download, raw.id) ||
    typeof raw.name !== 'string' ||
    raw.name.includes(token) ||
    typeof raw.size !== 'number' ||
    !Number.isSafeInteger(raw.size) ||
    raw.size < 0 ||
    raw.size > MAX_BYTES
  ) {
    return []
  }
  return [{ id: raw.id, name: safeName(raw.name), size: raw.size, url: raw.url_private_download }]
}

export function attachedFiles(files: unknown, token: string) {
  return Array.isArray(files) ? files.slice(0, 10).flatMap((raw: unknown) => hosted(raw, token)) : []
}

const unavailable = () => new HttpError(502, 'Slack did not return the expected attachment. Check files:read access.')

export async function fetchFile(file: SlackFile, token: string, fetcher: typeof fetch) {
  if (!downloadUrl(file.url, file.id) || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_BYTES) {
    throw unavailable()
  }
  const response = await fetcher(file.url, {
    method: 'GET',
    headers: { authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  }).catch(() => {
    throw unavailable()
  })
  if (response.status !== 200 || response.redirected) {
    await response.body?.cancel().catch(() => undefined)
    if (response.status === 429) {
      throw new HttpError(429, 'Slack is rate limiting downloads. Try again later.')
    }
    throw unavailable()
  }
  const bytes = await cappedBytes(response, file.size)
  if (bytes?.byteLength !== file.size || bytes.includes(token)) {
    throw unavailable()
  }
  return bytes
}
