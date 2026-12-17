import dns from 'node:dns/promises'
import type { SetiRelease, SetiReleaseNotes, SetiUpdateState } from '@seti/shared'
import { errorText } from './error-text.js'
import { addressProblem } from './pollers/fetch.js'
import { sectionOf } from './release/notes.js'
import { compareVersions } from './release/version.js'

/** The fetch the check calls; tests hand in one that reaches a fake release host. */
export type ReleaseFetch = (url: string, init: RequestInit) => Promise<Response>

/** Resolves a redirect's host, to refuse one at a private or local address. */
export type ReleaseLookup = (host: string) => Promise<{ address: string }[]>

export interface ReleaseCheckOptions {
  fetch?: ReleaseFetch
  lookup?: ReleaseLookup
  timeoutMs?: number
  maxBytes?: number
}

/** What a release install's update check found, for the update the What's new mod shows. */
export interface ReleaseCheck {
  state: SetiUpdateState
  release: SetiRelease | null
  error: string | null
}

const TIMEOUT_MS = 10_000
/** The changelog is read whole; past this it is not read at all, and the notes stay unknown. */
const CHANGELOG_MAX_BYTES = 1024 * 1024
const REDIRECTS_MAX = 3
const RELEASES_MAX = 10
const GROUPS_MAX = 6
const ITEMS_MAX = 40
const ITEM_CHARS = 300
const TITLE_CHARS = 40
const UPGRADE_NOTES = 'Upgrade notes'
const TAG = /^v(\d+\.\d+\.\d+)$/
const HEADING = /^## (\d+\.\d+\.\d+) /
const BULLET = /^[*-] /
const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g
/** Where a forge sends the raw files of a repository on its host; a new one is a code change. */
const RAW_HOSTS: ReadonlyMap<string, string> = new Map([['github.com', 'raw.githubusercontent.com']])

const systemLookup: ReleaseLookup = async (host) => dns.lookup(host, { all: true, order: 'verbatim' })

/** A reason the check stops, in words the About page shows as they are. */
class Refusal extends Error {}

/** Images as their alt text, nested ones too, and any `![` left as `[`, so no image survives. */
function withoutImages(text: string): string {
  let plain = text
  for (let before = ''; before !== plain;) {
    before = plain
    plain = plain.replace(IMAGE, '$1')
  }
  while (plain.includes('![')) {
    plain = plain.replaceAll('![', '[')
  }
  return plain
}

/** Text from the network as one line of plain ASCII with no image, cut to `max`. */
export function cleanLine(text: string, max: number): string {
  const plain = withoutImages(
    text
      .replace(/\s+/gu, ' ')
      .replace(/[^\x20-\x7e]/gu, '')
      .trim(),
  )
  const cut = plain.length > max ? `${plain.slice(0, max - 3).trimEnd()}...` : plain
  return withoutImages(cut)
}

/** The `### ` groups of a changelog section and their `- ` lines, a wrapped line joined on. */
function groupsOf(section: string): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  let items: string[] | null = null
  for (const raw of section.split('\n')) {
    const text = raw.trim()
    if (text.startsWith('### ')) {
      items = []
      groups.set(cleanLine(text.slice(4), TITLE_CHARS), items)
    } else if (items !== null && BULLET.test(text)) {
      items.push(text.slice(2))
    } else if (items !== null && text !== '' && items.length > 0) {
      items.push(`${items.pop() ?? ''} ${text}`)
    }
  }
  return groups
}

const cleanItems = (items: readonly string[]) =>
  items
    .slice(0, ITEMS_MAX)
    .map((item) => cleanLine(item, ITEM_CHARS))
    .filter((item) => item !== '')

function notesOf(version: string, section: string): SetiReleaseNotes {
  const groups = groupsOf(section)
  const changes = [...groups]
    .filter(([title]) => title !== UPGRADE_NOTES && title !== '')
    .map(([title, items]) => ({ title, items: cleanItems(items) }))
    .filter((group) => group.items.length > 0)
    .slice(0, GROUPS_MAX)
  return { version, upgrade_notes: cleanItems(groups.get(UPGRADE_NOTES) ?? []), changes }
}

/** The notes of every release after `from` up to `to` in a changelog, newest first. */
export function releaseNotes(changelog: string, from: string, to: string): SetiReleaseNotes[] {
  const versions = changelog.split('\n').flatMap((text) => HEADING.exec(text)?.[1] ?? [])
  return [...new Set(versions)]
    .filter((version) => compareVersions(version, from) > 0 && compareVersions(version, to) <= 0)
    .sort((a, b) => compareVersions(b, a))
    .slice(0, RELEASES_MAX)
    .map((version) => notesOf(version, sectionOf(changelog, version) ?? ''))
}

/** The URL when it is https with no user or password in it; a refusal otherwise. */
function httpsOnly(url: URL): URL {
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') {
    throw new Refusal(`Seti looks for releases over https only, not at ${url.protocol}//${url.host}`)
  }
  return url
}

interface Call {
  fetch: ReleaseFetch
  lookup: ReleaseLookup
  signal: AbortSignal
  maxBytes: number
}

/** One request with no credentials and no redirect followed. */
async function send(call: Call, url: URL): Promise<Response> {
  return call.fetch(url.href, {
    redirect: 'manual',
    credentials: 'omit',
    signal: call.signal,
    headers: { 'user-agent': 'Seti update check' },
  })
}

const redirected = (response: Response) => response.status >= 300 && response.status < 400

/** Where a redirect points, which must be https too. */
async function locationOf(response: Response, from: URL): Promise<URL> {
  await response.body?.cancel()
  const location = response.headers.get('location')
  if (location === null) {
    throw new Refusal('The release host redirected nowhere')
  }
  return httpsOnly(new URL(location, from))
}

/** The newest published version, read from where `<repo>/releases/latest` redirects. */
async function latestVersion(call: Call, repo: string): Promise<string> {
  const url = httpsOnly(new URL(`${repo}/releases/latest`))
  const response = await send(call, url)
  if (!redirected(response)) {
    await response.body?.cancel()
    throw new Refusal(
      response.ok ? 'No Seti release is published yet' : `The releases page answered ${String(response.status)}`,
    )
  }
  const tag = (await locationOf(response, url)).pathname.split('/').at(-1) ?? ''
  const version = TAG.exec(tag)?.[1]
  if (version === undefined) {
    throw new Refusal(tag === 'releases' ? 'No Seti release is published yet' : 'The releases page named no version')
  }
  return version
}

/** The body as text, refused once it passes `max` bytes. */
async function readCapped(response: Response, max: number): Promise<string> {
  const tooLarge = () => new Refusal(`The changelog is larger than ${String(Math.round(max / 1024))} KB`)
  if (Number(response.headers.get('content-length') ?? '0') > max) {
    await response.body?.cancel()
    throw tooLarge()
  }
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (let part = await reader?.read(); part !== undefined && !part.done; part = await reader?.read()) {
    total += part.value.byteLength
    if (total > max) {
      await reader?.cancel()
      throw tooLarge()
    }
    chunks.push(part.value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/** A changelog redirect stays on the repository's host or its raw-file host, at public addresses. */
async function allowedRedirect(call: Call, url: URL, repoHost: string): Promise<URL> {
  if (url.hostname !== repoHost && url.hostname !== RAW_HOSTS.get(repoHost)) {
    throw new Refusal(`The changelog redirected to ${url.hostname}, which is not the release host`)
  }
  const addresses = await call.lookup(url.hostname)
  if (addresses.length === 0 || addresses.some(({ address }) => addressProblem(address) !== null)) {
    throw new Refusal(`The changelog redirected to ${url.hostname} at a private or local address`)
  }
  return url
}

/** CHANGELOG.md at the release's tag, as `seti upgrade --check` reads it. */
async function readChangelogAt(call: Call, repo: string, version: string): Promise<string> {
  let url = httpsOnly(new URL(`${repo}/raw/v${version}/CHANGELOG.md`))
  const repoHost = url.hostname
  for (let hop = 0; hop <= REDIRECTS_MAX; hop++) {
    const response = await send(call, url)
    if (!redirected(response)) {
      if (!response.ok) {
        await response.body?.cancel()
        throw new Refusal(`The changelog answered ${String(response.status)}`)
      }
      return readCapped(response, call.maxBytes)
    }
    url = await allowedRedirect(call, await locationOf(response, url), repoHost)
  }
  throw new Refusal('The changelog redirected too often')
}

function reasonOf(e: unknown, call: Call, timeoutMs: number): string {
  if (call.signal.aborted) {
    return `The release host did not answer within ${String(timeoutMs / 1000)} s`
  }
  return e instanceof Refusal ? e.message : `Could not reach the release host: ${errorText(e)}`
}

/** The notes between the running and the latest release; null when they cannot be read. */
async function notesBetween(call: Call, repo: string, from: string, to: string): Promise<SetiReleaseNotes[] | null> {
  try {
    return releaseNotes(await readChangelogAt(call, repo, to), from, to)
  } catch {
    return null
  }
}

/**
 * Whether a newer release than `running` is published at `repository`, the way `seti upgrade
 * --check` asks: where `<repository>/releases/latest` redirects, then the changelog at its tag.
 */
export async function checkRelease(
  repository: string,
  running: string,
  options: ReleaseCheckOptions = {},
): Promise<ReleaseCheck> {
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS
  const call: Call = {
    fetch: options.fetch ?? fetch,
    lookup: options.lookup ?? systemLookup,
    signal: AbortSignal.timeout(timeoutMs),
    maxBytes: options.maxBytes ?? CHANGELOG_MAX_BYTES,
  }
  let repo = repository
  while (repo.endsWith('/')) {
    repo = repo.slice(0, -1)
  }
  try {
    const version = await latestVersion(call, repo)
    const url = `${repo}/releases/tag/v${version}`
    if (compareVersions(version, running) <= 0) {
      return { state: 'current', release: { version, url, notes: [] }, error: null }
    }
    const notes = await notesBetween(call, repo, running, version)
    return { state: 'available', release: { version, url, notes }, error: null }
  } catch (e) {
    return { state: 'unknown', release: null, error: reasonOf(e, call, timeoutMs) }
  }
}
