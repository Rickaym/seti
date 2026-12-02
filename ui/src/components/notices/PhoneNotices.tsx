import { useMemo, useState, type RefObject } from 'react'
import { phoneSplit } from '@/lib/notice-stack'
import type { Route } from '@/lib/route'
import { NoticeBar, NoticeChip } from './NoticeBar'
import { NoticeLine } from './NoticeLine'
import { NoticeSheet } from './NoticeSheet'
import { useNoticeEntries } from './use-notice-entries'

/**
 * How a phone shows notifications: never a stack over the content. What waits on the user is one
 * line low on the screen that opens a sheet of full cards; a notice that passes is one brief line
 * at the top, and a failure one that stays there until dismissed. While the keyboard is up only
 * a count shows.
 */
export function PhoneNotices({ route, main }: { route: Route; main: RefObject<HTMLElement | null> }) {
  const entries = useNoticeEntries(route)
  const split = useMemo(() => phoneSplit(entries.items), [entries.items])
  const [open, setOpen] = useState(false)
  const sheet = useMemo(
    () => [...split.waiting, ...split.failures].toSorted((a, b) => a.at.localeCompare(b.at)),
    [split],
  )
  const pending = split.waiting.filter((entry) => !entries.answered.has(entry.key))
  if (open && sheet.length === 0) {
    setOpen(false)
  }
  const show = () => {
    setOpen(true)
  }
  return (
    <>
      <NoticeLine
        passing={split.passing}
        failures={split.failures}
        hidden={open}
        onDetails={show}
        onDismiss={entries.dismiss}
      />
      <NoticeBar pending={pending} entries={entries} main={main} hidden={open} onOpen={show} />
      {!open && <NoticeChip count={pending.length + split.failures.length} onOpen={show} />}
      <NoticeSheet open={open} onOpenChange={setOpen} items={sheet} entries={entries} />
    </>
  )
}
