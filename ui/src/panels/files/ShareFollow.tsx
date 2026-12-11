import type { Share } from '@seti/shared'
import { Footprints, Link2Off, Send, TriangleAlert } from 'lucide-react'
import { useId } from 'react'
import { apiPost, apiPut } from '@/api'
import { Hint } from '@/components/Hint'
import { RelativeTime } from '@/components/RelativeTime'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useBusy } from '@/hooks/useBusy'

const FOLLOW_LINE = 'Each change of the file goes out once the secret scan passes.'

const FROZEN_LINE = 'Visitors see this copy until you update it.'

const FOLLOW_HINT = 'On, the link serves the file as it changes. Off keeps the link a frozen copy.'

interface FollowProps {
  checked: boolean
  disabled?: boolean
  onChange: (on: boolean) => void
}

/** The Follow file switch of a link: on, each clean change goes out; off, a frozen copy. */
export function FollowSwitch({ checked, disabled = false, onChange }: FollowProps) {
  const id = useId()
  return (
    <div className="flex items-start gap-2">
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} className="mt-0.5" />
      <label htmlFor={id} className="grid gap-0.5 pointer-coarse:min-h-11">
        <Hint text={FOLLOW_HINT}>
          <span className="inline-flex w-fit items-center gap-1">
            <Footprints className="size-3.5" aria-hidden />
            Follow file
          </span>
        </Hint>
        <span className="text-xs text-muted-foreground">{checked ? FOLLOW_LINE : FROZEN_LINE}</span>
      </label>
    </div>
  )
}

/** The Follow file switch of a link that exists, saved as soon as it changes. */
export function ShareFollow({ share, onChange }: { share: Share; onChange: (share: Share) => void }) {
  const { busy, run } = useBusy()
  const set = (on: boolean) =>
    void run(async () => {
      onChange(await apiPut<Share>(`/shares/${share.id}/follow`, { follow: on }))
    })
  return <FollowSwitch checked={share.follow} disabled={busy} onChange={set} />
}

/** What the link serves: the file as it changes, since when, or a frozen copy. */
export function FollowState({ share }: { share: Share }) {
  return share.follow ? (
    <>
      Follows the file, last change <RelativeTime iso={share.published_at} />
    </>
  ) : (
    <>Frozen at version {share.version}</>
  )
}

interface HeldProps {
  share: Share
  onChange: (share: Share) => void
  /** Reads the share again, as after a publish the server refused because the file moved on. */
  onReload: () => void
  onStop: () => void
}

/** A change the link held back: why, and the user's own Publish this version or Stop sharing. */
export function HeldChange({ share, onChange, onReload, onStop }: HeldProps) {
  const { busy, run } = useBusy()
  const { held } = share
  if (held === null) {
    return null
  }
  const { sha256, findings } = held
  const publish = async () => {
    if (sha256 === null) {
      return
    }
    const done = await run(async () => {
      onChange(await apiPost<Share>(`/shares/${share.id}/publish`, { sha256 }))
    })
    if (!done) {
      onReload()
    }
  }
  return (
    <div className="space-y-2" role="status" aria-label="Held change" data-testid="share-held">
      <p className="flex items-start gap-1.5">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden />
        <span>
          {share.name} changed and was not published: {held.reason}
        </span>
      </p>
      {findings.length > 0 && (
        <ul className="space-y-0.5 text-xs text-muted-foreground" aria-label="Findings">
          {findings.map((finding) => (
            <li key={`${String(finding.line)} ${finding.kind}`}>
              Line {finding.line}: {finding.kind}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-1.5">
        {sha256 !== null && findings.length > 0 && (
          <Hint text="Publish the version these findings belong to">
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => void publish()}>
              <Send />
              Publish this version
            </Button>
          </Hint>
        )}
        <Button size="sm" variant="outline" disabled={busy} onClick={onStop}>
          <Link2Off />
          Stop sharing
        </Button>
      </div>
    </div>
  )
}
