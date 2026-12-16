import type { UiModApi } from '@seti/mod-api'
import { Check, UserRound, UserX, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { RowCells } from './settings-parts.js'

/** The names to pick from, by the hash of each, and the pick as the server holds it. */
interface SelfList {
  candidates: { id: string; name: string; events: number }[]
  picked: string | null
  none: boolean
}

type Choice = { id: string } | { none: true } | { clear: true }

function useSelfList(api: UiModApi) {
  const [list, setList] = useState<SelfList | null>(null)
  const load = useCallback(() => {
    api.request<SelfList>('GET', '/self').then(setList, (e: unknown) => {
      api.kit.fail('Could not read the names on your meetings', api.kit.errorText(e))
    })
  }, [api])
  useEffect(load, [load])
  const choose = (body: Choice, after: () => void) => {
    api.request<SelfList>('POST', '/self', body).then(
      (next) => {
        setList(next)
        after()
      },
      (e: unknown) => {
        api.kit.fail('Could not save which one is you', api.kit.errorText(e))
      },
    )
  }
  return { list, choose }
}

/** The row's line: who the user picked, that none is them, or that nobody is picked yet. */
function pickLine(list: SelfList | null): string {
  if (list === null) {
    return 'Loading...'
  }
  if (list.none) {
    return 'None of the names'
  }
  if (list.picked === null) {
    return 'Not picked'
  }
  return list.candidates.find((one) => one.id === list.picked)?.name ?? 'Picked'
}

/** The names on the user's meetings, most frequent first, and None of these, as the row's detail. */
function Candidates({ api, list, choose }: { api: UiModApi; list: SelfList; choose: (body: Choice) => void }) {
  if (list.candidates.length === 0) {
    return <p className="py-2 pr-3 pl-9 text-meta text-muted-foreground max-md:pl-4">No names on your meetings yet.</p>
  }
  return (
    <div className="flex flex-col gap-1 py-2 pr-3 pl-9 max-md:pl-4">
      <p className="text-meta text-muted-foreground">
        Which of these is you? The card then follows your own answer to each meeting.
      </p>
      <ul aria-label="Names on your meetings" className="flex flex-col">
        {list.candidates.map((one) => (
          <li key={one.id}>
            <button
              type="button"
              onClick={() => {
                choose({ id: one.id })
              }}
              className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-ring pointer-coarse:min-h-11"
            >
              <span className="min-w-0 flex-1 truncate">{one.name}</span>
              {one.id === list.picked && <Check aria-label="Picked" className="size-3.5 shrink-0" />}
            </button>
          </li>
        ))}
      </ul>
      <div>
        <api.kit.Button
          variant="ghost"
          size="xs"
          className="max-md:h-11"
          onClick={() => {
            choose({ none: true })
          }}
        >
          <UserX />
          None of these
        </api.kit.Button>
      </div>
    </div>
  )
}

/**
 * Which attendee is the user, picked once from the names on their meetings, as a source row:
 * Pick under it while nobody is picked, Clear at its end, and the names as its detail. Seti keeps
 * only a hash of the pick; the names show here and nowhere else.
 */
export function SelfRow({ api, onDone }: { api: UiModApi; onDone: () => void }) {
  const { kit } = api
  const { list, choose } = useSelfList(api)
  const [open, setOpen] = useState(false)
  const pick = (body: Choice) => {
    choose(body, () => {
      setOpen(false)
      onDone()
    })
  }
  const chosen = list !== null && (list.picked !== null || list.none)
  const waiting = list !== null && !chosen && list.candidates.length > 0 && !open
  return (
    <kit.ListRow
      open={list === null ? null : open}
      onToggle={() => {
        setOpen(!open)
      }}
      cells={
        <RowCells
          kit={kit}
          icon={<UserRound aria-hidden className="size-4 text-muted-foreground" />}
          name="You"
          status={null}
          line={pickLine(list)}
        />
      }
      actions={
        chosen ? (
          <kit.Hint text="Clear: forget which one is you; every meeting then counts as attended">
            <kit.Button
              type="button"
              variant="outline"
              size="icon-xs"
              aria-label="Clear which one is you"
              className="max-md:size-11"
              onClick={() => {
                pick({ clear: true })
              }}
            >
              <X />
            </kit.Button>
          </kit.Hint>
        ) : undefined
      }
      notes={
        waiting ? (
          <kit.RowNote flag="Not picked.">
            <kit.Hint text="Pick which name on your meetings is you, so the card follows your own answer">
              <kit.Button
                type="button"
                size="xs"
                className="max-md:h-11"
                onClick={() => {
                  setOpen(true)
                }}
              >
                <UserRound />
                Pick
              </kit.Button>
            </kit.Hint>
          </kit.RowNote>
        ) : null
      }
    >
      {list !== null && <Candidates api={api} list={list} choose={pick} />}
    </kit.ListRow>
  )
}
