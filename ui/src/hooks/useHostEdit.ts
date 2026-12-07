import { hostFlags, requestHostPattern, type ChangeRequest } from '@seti/shared'
import { useState } from 'react'

/** The edited host once valid, or why it is not. */
export function checkHost(text: string): { host: string } | { refusal: string } {
  const parsed = requestHostPattern.safeParse(text)
  return parsed.success ? { host: parsed.data } : { refusal: parsed.error.issues[0]?.message ?? 'Check the host' }
}

/**
 * The host request as the user is editing it: the host Allow sends when it differs from the asked
 * one, the request shown with it, and its flags read from the host shown.
 */
export function useHostEdit(request: ChangeRequest) {
  const asked = request.change.kind === 'allow_host' ? request.change.host : null
  const [text, setText] = useState<string | null>(null)
  const checked = text === null ? null : checkHost(text)
  const host = checked !== null && 'host' in checked ? checked.host : null
  const shown =
    host !== null && request.change.kind === 'allow_host'
      ? { ...request, change: { ...request.change, host } }
      : request
  const flags = shown.change.kind === 'allow_host' ? hostFlags(shown.change.host) : request.flags
  return {
    asked,
    text,
    shown,
    flags,
    edited: host === asked ? null : host,
    invalid: checked !== null && 'refusal' in checked,
    setText,
    toggle: () => {
      setText((prev) => (prev === null ? asked : null))
    },
  }
}

export type HostEdit = ReturnType<typeof useHostEdit>
