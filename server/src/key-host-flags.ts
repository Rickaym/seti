import { domainToUnicode } from 'node:url'
import { hostFlags, siteOf } from '@seti/shared'

/** Letters and pairs that read alike in a host name, folded to one form. */
const CONFUSABLES: readonly [RegExp, string][] = [
  [/rn/g, 'm'],
  [/vv/g, 'w'],
  [/0/g, 'o'],
  [/[1i]/g, 'l'],
  [/5/g, 's'],
  [/-/g, ''],
]

const skeleton = (site: string): string =>
  CONFUSABLES.reduce(
    (text, [from, to]) => text.replace(from, to),
    domainToUnicode(site).normalize('NFKD').replace(/\p{M}/gu, ''),
  )

/** Whether one insertion, deletion or substitution turns a into b. */
function oneEditApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) {
    return false
  }
  let i = 0
  while (i < a.length && a[i] === b[i]) {
    i++
  }
  const rest = (from: number, to: number) => a.slice(from) === b.slice(to)
  return rest(i + 1, i + 1) || rest(i + 1, i) || rest(i, i + 1)
}

const looksAlike = (a: string, b: string): boolean => {
  const [siteA, siteB] = [siteOf(a), siteOf(b)]
  return siteA !== siteB && (skeleton(siteA) === skeleton(siteB) || oneEditApart(siteA, siteB))
}

/** An international name as the letters it shows, so the card never hides one behind punycode. */
function unicodeFlag(host: string): string[] {
  const shown = domainToUnicode(host.replace(/^\*\./, ''))
  return shown === '' || shown === host.replace(/^\*\./, '') ? [] : [`International name: ${host} reads as ${shown}`]
}

/**
 * What the card shows before the user lets a key go to more hosts: wildcards, addresses,
 * international names, and hosts that look like one a connection already uses, both named.
 */
export function keyHostFlags(adds: readonly string[], known: readonly string[]): string[] {
  const flags = adds.flatMap((host) => [
    ...hostFlags(host),
    ...unicodeFlag(host),
    ...known.filter((other) => looksAlike(host, other)).map((other) => `${host} looks like ${other}`),
  ])
  return [...new Set(flags)]
}

/** The international names among a mail's hosts and the pairs of them that look alike. */
export function lookAlikeHosts(hosts: readonly string[]): string[] {
  const flags = hosts.flatMap((host, i) => [
    ...unicodeFlag(host),
    ...hosts
      .slice(i + 1)
      .filter((other) => looksAlike(host, other))
      .map((other) => `${host} looks like ${other}`),
  ])
  return [...new Set(flags)]
}
