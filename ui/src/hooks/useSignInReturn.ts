import { SIGNED_IN_PARAM, type SignInDone } from '@seti/shared'
import { useEffect } from 'react'
import { apiPost } from '@/api'
import { toast } from '@/lib/toast'

let pending: string | null = null

/**
 * Takes a finished sign-in's id off the address before the first render, so no component, mod
 * frame, reload or copied link ever sees it; `useSignInReturn` reads it once.
 */
export function stripSignInResult(): void {
  const url = new URL(window.location.href)
  const id = url.searchParams.get(SIGNED_IN_PARAM)
  if (id === null) {
    return
  }
  url.searchParams.delete(SIGNED_IN_PARAM)
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  pending = id
}

/**
 * A sign-in to an MCP server or a mod's service comes straight back to the page it started from;
 * the server tells this browser, once, how it ended, and the page shows that as a notice.
 */
export function useSignInReturn(): void {
  useEffect(() => {
    const id = pending
    pending = null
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
