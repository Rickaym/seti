import { getPublicSuffix } from 'tldts'

/**
 * Host patterns in the network allowlist. `*` stands for one or more letters, digits or
 * hyphens and `{n}` for one or more digits, both in the first label only, one per pattern,
 * never across a dot. A leading `*.` keeps its older meaning: every subdomain, at any depth.
 */
const LABEL = '[a-z0-9](?:[a-z0-9-]*[a-z0-9])?'
const PATTERN_LABEL = String.raw`(?:[a-z0-9][a-z0-9-]*)?(?:\*|\{n\})(?:[a-z0-9-]*[a-z0-9])?`
const ANY_LABEL = `(?:${PATTERN_LABEL}|${LABEL})`

/** A host name or host pattern, as a regular expression source without anchors. */
export const HOST_OR_PATTERN = `${ANY_LABEL}(?:\\.${ANY_LABEL})*`

const TOKEN = /\*|\{n\}/g
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/

/** Whether an allowlist host has a `*` or `{n}` in it. */
export const isHostPattern = (host: string): boolean => host.includes('*') || host.includes('{n}')

/** A pattern whose only token is a leading `*.`, as allowlists wrote it before other patterns. */
export const isSubdomainWildcard = (host: string): boolean => host.startsWith('*.') && !isHostPattern(host.slice(2))

const isAddress = (host: string) => IPV4.test(host) || host.includes(':') || host.startsWith('[')

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function labelMatches(label: string, pattern: string): boolean {
  const source = pattern
    .split(/(\*|\{n\})/)
    .map((part) => {
      if (part === '*') {
        return '[a-z0-9-]+'
      }
      return part === '{n}' ? '[0-9]+' : escaped(part)
    })
    .join('')
  return new RegExp(`^${source}$`).test(label)
}

/** Whether a host name is an allowlist host or fits its pattern; an address never fits a pattern. */
export function hostPatternMatches(pattern: string, host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '')
  if (!isHostPattern(pattern)) {
    return name === pattern
  }
  if (isAddress(name)) {
    return false
  }
  if (isSubdomainWildcard(pattern)) {
    const suffix = pattern.slice(1)
    return name.endsWith(suffix) && name.length > suffix.length
  }
  const dot = pattern.indexOf('.')
  const rest = pattern.slice(dot)
  if (dot < 0 || !name.endsWith(rest)) {
    return false
  }
  const head = name.slice(0, name.length - rest.length)
  return !head.includes('.') && labelMatches(head, pattern.slice(0, dot))
}

/** Suffixes where anyone can sign up for the label in front, as a storage account or a site. */
const MULTI_TENANT: readonly [RegExp, string][] = [
  [/^blob\.core\.windows\.net$/, 'Azure storage account'],
  [/^(file|queue|table|dfs|web)\.core\.windows\.net$/, 'Azure storage account'],
  [/^s3([.-][a-z0-9-]+)?\.amazonaws\.com$/, 'Amazon S3 bucket'],
  [/^storage\.googleapis\.com$/, 'Google Cloud Storage bucket'],
  [/^github\.io$/, 'GitHub Pages site'],
  [/^vercel\.app$/, 'Vercel deployment'],
  [/^netlify\.app$/, 'Netlify site'],
  [/^cloudfront\.net$/, 'CloudFront distribution'],
  [/^(web\.app|firebaseapp\.com)$/, 'Firebase site'],
  [/^(pages|workers|r2)\.dev$/, 'Cloudflare site'],
  [/^herokuapp\.com$/, 'Heroku app'],
  [/^azurewebsites\.net$/, 'Azure web app'],
  [/^appspot\.com$/, 'App Engine app'],
]

/** What anyone can create under a suffix, such as "Azure storage account"; null when not shared. */
export const tenantOf = (suffix: string): string | null =>
  MULTI_TENANT.find(([shape]) => shape.test(suffix))?.[1] ?? null

/** The pattern's first label and the fixed rest after its first dot. */
function split(pattern: string): { first: string; rest: string } {
  const dot = pattern.indexOf('.')
  return dot < 0 ? { first: pattern, rest: '' } : { first: pattern.slice(0, dot), rest: pattern.slice(dot + 1) }
}

const isIcannSuffix = (domain: string) => getPublicSuffix(domain, { allowPrivateDomains: false }) === domain

/**
 * Why the allowlist takes no such pattern, or null: a token past the first label, two tokens,
 * a pattern anyone could register a domain for, or any account under a shared suffix.
 */
export function hostPatternRefusal(pattern: string): string | null {
  if (!isHostPattern(pattern)) {
    return null
  }
  const { first, rest } = split(pattern)
  if (isHostPattern(rest)) {
    return 'Only the first part of a host, before the first dot, can hold * or {n}'
  }
  if ((first.match(TOKEN) ?? []).length > 1) {
    return 'Use one * or {n} in a pattern'
  }
  if (!rest.includes('.') || isIcannSuffix(rest)) {
    return `Anyone can register a domain that fits ${pattern}; keep the domain itself fixed`
  }
  const tenant = tenantOf(rest)
  if (tenant !== null && (first === '*' || first === '{n}')) {
    return `${pattern} reaches any ${tenant}, including ones other people control; keep part of the name fixed, as in name{n}.${rest}`
  }
  return null
}

/** The one-line caution for a pattern under a shared suffix, where others can make a fitting name. */
export function hostPatternCaution(pattern: string): string | null {
  const { first, rest } = split(pattern)
  const tenant = isHostPattern(first) ? tenantOf(rest) : null
  if (tenant === null) {
    return null
  }
  const article = /^[aeiou]/i.test(tenant) ? 'an' : 'a'
  return `Anyone can create ${article} ${tenant} named to fit ${first}, so this may reach ones other people control`
}

const TOKEN_WORDS: Record<string, string> = { '*': 'any letters, digits or hyphens', '{n}': 'digits' }

/** What a pattern covers in plain words; null for a single host. */
export function describeHostPattern(pattern: string): string | null {
  if (!isHostPattern(pattern)) {
    return null
  }
  if (isSubdomainWildcard(pattern)) {
    return `Every subdomain of ${pattern.slice(2)}`
  }
  const { first, rest } = split(pattern)
  const [prefix = '', token = '*', suffix = ''] = first.split(/(\*|\{n\})/)
  const words = TOKEN_WORDS[token] ?? token
  const shape = [prefix, words, suffix].filter((part) => part !== '')
  const joint = prefix === '' || suffix === '' ? ' then ' : ', '
  const named = shape.length === 1 ? words : shape.join(joint)
  return `Hosts named ${named}, under ${rest}`
}

/** A host name that varies in a known way, and the pattern that covers every name of it. */
export interface HostFamily {
  label: string
  pattern: string
}

/** Kept tiny and factual: only families whose owner documents the varying part. */
export const HOST_FAMILIES: readonly HostFamily[] = [
  { label: 'Allow all GitHub Actions log hosts', pattern: 'productionresultssa{n}.blob.core.windows.net' },
]

/** The known family a requested host belongs to, for the request card's suggestion. */
export const familyOf = (host: string): HostFamily | null =>
  HOST_FAMILIES.find((family) => family.pattern !== host && hostPatternMatches(family.pattern, host)) ?? null

const splitEntry = (entry: string): [string, string] => {
  const colon = entry.lastIndexOf(':')
  return colon < 0 ? [entry, ''] : [entry.slice(0, colon), entry.slice(colon)]
}

/** Exact allowlist entries one pattern entry covers on the same port, which it can replace. */
export interface PatternSuggestion {
  /** The pattern entry, with the port the replaced entries name. */
  entry: string
  replaces: string[]
}

/**
 * Where one pattern could stand for several listed hosts: a known family's pattern, or a
 * listed pattern that makes listed hosts redundant. Ports must agree; no entry is widened.
 */
export function patternSuggestions(entries: readonly string[]): PatternSuggestion[] {
  const listed = entries.filter((entry) => isHostPattern(entry))
  const candidates = [
    ...new Set([...listed.map((entry) => splitEntry(entry)[0]), ...HOST_FAMILIES.map((f) => f.pattern)]),
  ]
  const suggestions: PatternSuggestion[] = []
  for (const pattern of candidates) {
    const byPort = new Map<string, string[]>()
    for (const entry of entries) {
      const [host, port] = splitEntry(entry)
      if (!isHostPattern(host) && hostPatternMatches(pattern, host)) {
        byPort.set(port, [...(byPort.get(port) ?? []), entry])
      }
    }
    for (const [port, replaces] of byPort) {
      const entry = `${pattern}${port}`
      if (replaces.length >= (entries.includes(entry) ? 1 : 2)) {
        suggestions.push({ entry, replaces })
      }
    }
  }
  return suggestions
}

/** The allowlist with a suggestion applied: its hosts out, its pattern in where they stood. */
export function applySuggestion(entries: readonly string[], suggestion: PatternSuggestion): string[] {
  const at = entries.findIndex((entry) => suggestion.replaces.includes(entry))
  const kept = entries.filter((entry) => !suggestion.replaces.includes(entry) && entry !== suggestion.entry)
  const place = entries.slice(0, at).filter((entry) => kept.includes(entry)).length
  return [...kept.slice(0, place), suggestion.entry, ...kept.slice(place)]
}
