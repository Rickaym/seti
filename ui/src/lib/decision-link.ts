import { NO_REQUESTS, type PendingRequests } from '@seti/shared'
import { noticeItems } from '@/lib/request-notices'
import type { Route } from '@/lib/route'

export const isDecisionTag = (tag: string) => /^decision-[A-Za-z0-9_-]{43}$/.test(tag)

export function openedTag(route: Route): string | null {
  if (route.section === 'requests' && route.id !== null && isDecisionTag(route.id)) {
    return route.id
  }
  if (
    route.section === 'settings' &&
    route.id === 'notifications' &&
    route.detail !== null &&
    /^test-[0-9a-f-]{36}$/i.test(route.detail)
  ) {
    return route.detail
  }
  return null
}

/** Matches the server's opaque tag. No request text or raw identifiers in the URL. */
export async function decisionTag(key: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const encoded = btoa(String.fromCharCode(...new Uint8Array(hash)))
  return `decision-${encoded.replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`
}

/** A push for a group opens every field in it and no unrelated questions from that agent. */
export async function linkedRequest(requests: PendingRequests, tag: string): Promise<PendingRequests | null> {
  const items = noticeItems(requests)
  const tags = await Promise.all(items.map(async (item) => decisionTag(item.key)))
  const notice = items[tags.indexOf(tag)]?.notice
  switch (notice?.kind) {
    case 'permission':
      return { ...NO_REQUESTS, permissions: requests.permissions.filter((each) => each.id === notice.request.id) }
    case 'question':
      return { ...NO_REQUESTS, questions: [...notice.questions] }
    case 'change':
      return { ...NO_REQUESTS, access: [notice.request] }
    case 'share':
      return { ...NO_REQUESTS, shares: [notice.share] }
    case undefined:
      return null
  }
}
