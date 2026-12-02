import { useMemo, useState, type RefObject } from 'react'
import { phoneSplit } from '@/lib/notice-stack'
import type { Route } from '@/lib/route'
import { NoticeBar, NoticeChip } from './NoticeBar'
import { NoticeLine } from './NoticeLine'
import { NoticeSheet } from './NoticeSheet'
import { useNoticeEntries } from './use-notice-entries'

/**
 * How a phone shows notifications: never a stack over the content. What waits on the user, a
 * failure included, is one line low on the screen that opens a sheet of full cards; a notice that
 * passes is one brief line at the top. While the keyboard is up only a count shows.
 */
export function PhoneNotices({ route, main }: { route: Route; main: RefObject<HTMLElement | null> }) {
  const entries = useNoticeEntries(route)
  const split = useMemo(() => phoneSplit(entries.items), [entries.items])
  const [open, setOpen] = useState(false)
  const place = [route.section, route.id, route.sub, route.detail, route.terminal].join('/')
  const [shownAt, setShownAt] = useState(place)
  if (shownAt !== place) {
    setShownAt(place)
    setOpen(false)
  }
  const pending = split.waiting.filter((entry) => !entries.answered.has(entry.key))
  if (open && split.waiting.length === 0) {
    setOpen(false)
  }
  const show = () => {
    setOpen(true)
  }
  return (
    <>
      <NoticeLine passing={split.passing} hidden={open} />
      <NoticeBar pending={pending} entries={entries} main={main} hidden={open} onOpen={show} />
      {!open && <NoticeChip count={pending.length} onOpen={show} />}
      <NoticeSheet open={open} onOpenChange={setOpen} items={split.waiting} entries={entries} />
    </>
  )
}
