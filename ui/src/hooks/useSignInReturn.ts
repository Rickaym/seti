import { SIGNED_IN_PARAM, type SignInDone } from '@seti/shared'
import { useEffect } from 'react'
import { apiPost } from '@/api'
import { toast } from '@/lib/toast'

/** Takes a finished sign-in's id off the address, so a reload or a copied link never repeats it. */
function takeResultId(): string | null {
  const url = new URL(window.location.href)
  const id = url.searchParams.get(SIGNED_IN_PARAM)
  if (id === null) {
    return null
  }
  url.searchParams.delete(SIGNED_IN_PARAM)
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  return id
}

/**
 * A sign-in to an MCP server or a mod's service comes straight back to the page it started from;
 * the server tells this browser, once, how it ended, and the page shows that as a notice.
 */
export function useSignInReturn(): void {
  useEffect(() => {
    const id = takeResultId()
    if (id === null) {
      return
    }
    apiPost<SignInDone>(`/mcp/auth/result/${encodeURIComponent(id)}`, {})
      .then((done) => {
        toast.success(done.title, done.message === null ? {} : { description: done.message })
      })
      .catch(() => undefined)
  }, [])
}
