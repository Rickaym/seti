import type { PendingRequests } from '@seti/shared'
import { useEffect, useState } from 'react'
import { CalmPageBar } from '@/components/CalmPageBar'
import { Button } from '@/components/ui/button'
import { syncRequests, useRequests } from '@/hooks/useRequests'
import { linkedRequest } from '@/lib/decision-link'
import { navigate } from '@/lib/route'
import { RequestsView } from './RequestsView'

/** One authenticated decision, independent of the current workspace and any list filters. */
function Decision({ requests }: { requests: PendingRequests }) {
  const share = requests.shares[0]
  if (share === undefined) {
    return <RequestsView requests={requests} submitLabel="Submit" />
  }
  return (
    <div className="space-y-3 p-5 text-sm">
      <p>
        {share.task_title} &middot; {share.name} changed and was not published. {share.held.reason}
      </p>
      <Button
        onClick={() => {
          navigate('settings', 'sharing')
        }}
      >
        Review shared files
      </Button>
    </div>
  )
}

export function LinkedRequest({ tag }: { tag: string }) {
  const { requests } = useRequests()
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [match, setMatch] = useState<PendingRequests | null>()
  useEffect(() => {
    if (status !== 'loading') {
      return
    }
    let cancelled = false
    void syncRequests().then((ok) => {
      if (!cancelled) {
        setStatus(ok ? 'ready' : 'error')
      }
    })
    return () => {
      cancelled = true
    }
  }, [status])
  useEffect(() => {
    if (status !== 'ready') {
      return
    }
    let cancelled = false
    void linkedRequest(requests, tag)
      .then((value) => {
        if (!cancelled) {
          setMatch(value)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('error')
        }
      })
    return () => {
      cancelled = true
    }
  }, [status, requests, tag])
  const all = (
    <Button
      variant="ghost"
      onClick={() => {
        navigate('requests')
      }}
    >
      All requests
    </Button>
  )
  return (
    <div className="flex h-full min-h-0 flex-col">
      <CalmPageBar title="Request" actions={all} />
      {status === 'error' && (
        <div role="alert" className="space-y-2 p-5 text-sm">
          <p>Could not check this request.</p>
          <Button
            onClick={() => {
              setStatus('loading')
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {status !== 'error' && (match === null || match === undefined) && (
        <p role="status" className="p-5 text-sm text-muted-foreground">
          {match === null ? 'This request is no longer waiting for an answer.' : 'Checking this request\u2026'}
        </p>
      )}
      {status === 'ready' && match !== null && match !== undefined && (
        <div className="mx-auto flex min-h-0 w-full max-w-190 flex-1 flex-col">
          <Decision requests={match} />
        </div>
      )}
    </div>
  )
}
