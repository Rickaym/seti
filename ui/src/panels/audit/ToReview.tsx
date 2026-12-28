import { AUDITED_LIST_MAX } from '@seti/shared'
import { CheckCheck, ChevronsDown, Eye } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { ToggleButton } from '@/components/ToggleButton'
import { LeavingList } from '@/components/motion/Leaving'
import { Button } from '@/components/ui/button'
import { markSeen, useAuditedCalls } from '@/hooks/useAuditedCalls'
import { useNow } from '@/hooks/useNow'
import { attempt } from '@/lib/attempt'
import { SECTION_LABEL } from '@/lib/section-label'
import { AuditedRow } from '@/panels/audit/AuditedRow'
import { byDay } from '@/panels/audit/audited-words'

const PAGE = 50
const TICK_MS = 60_000

const EMPTY = 'Nothing to look over. Calls an Audit rule lets run show here; add one in Settings, Permissions.'

/** The calls Audit rules let run, by day, until the user marks them seen. */
export function ToReview() {
  const [seen, setSeen] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const { data, error } = useAuditedCalls({ seen, limit })
  const now = useNow(true, TICK_MS)
  const calls = data?.calls ?? []
  const newest = calls.find((call) => call.seen_at === null)
  return (
    <section aria-label="To review" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <ToggleButton
          pressed={seen}
          onPressedChange={(on) => {
            setSeen(on)
            setLimit(PAGE)
          }}
          icon={Eye}
          label="Show seen"
          hint="List the calls you marked seen too"
          className="pointer-coarse:h-11 pointer-coarse:px-3"
        />
        {newest !== undefined && (
          <Hint text="Clear every row, older ones too; each stays saved">
            <Button
              variant="ghost"
              size="sm"
              className="pointer-coarse:h-11 pointer-coarse:px-3"
              onClick={() => void attempt(async () => markSeen({ through: newest.id }))}
            >
              <CheckCheck />
              All seen
            </Button>
          </Hint>
        )}
      </div>
      {error !== null && (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {calls.length === 0 && error === null && (
        <p className="p-3 text-sm text-muted-foreground">{data === undefined ? 'Loading...' : EMPTY}</p>
      )}
      {byDay(calls, now).map((day) => (
        <section key={day.key} aria-label={day.label}>
          <h2 className={SECTION_LABEL}>{day.label}</h2>
          <ul>
            <LeavingList items={day.calls} keyOf={(call) => call.id} as="li" grow>
              {(call) => <AuditedRow call={call} />}
            </LeavingList>
          </ul>
        </section>
      ))}
      {data?.more === true &&
        (limit < AUDITED_LIST_MAX ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setLimit(limit + PAGE)
            }}
          >
            <ChevronsDown />
            Load older
          </Button>
        ) : (
          <p className="text-xs text-muted-foreground">Older calls are in the audit log.</p>
        ))}
    </section>
  )
}
