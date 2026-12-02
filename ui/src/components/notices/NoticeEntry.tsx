import { ToastNoticeCard } from '@/components/notices/ToastNoticeCard'
import { RequestNoticeCard } from '@/components/requests/RequestNoticeCard'
import type { StackItem } from '@/lib/notice-stack'
import { navigate } from '@/lib/route'
import { settleToast } from '@/lib/toast'
import type { NoticeEntries } from './use-notice-entries'

interface EntryProps {
  entry: StackItem
  /** Changes each time the notice moves, which arms its acting buttons again. */
  layout: number
  entries: Pick<NoticeEntries, 'answered' | 'settle' | 'drop' | 'dismiss'>
}

/** One notice as its full card: a request with its answers, or any other notice with its buttons. */
export function NoticeEntry({ entry, layout, entries }: EntryProps) {
  const { answered, settle, drop, dismiss } = entries
  if (entry.type === 'request') {
    return (
      <RequestNoticeCard
        item={entry.item}
        layout={layout}
        settled={answered.get(entry.key)?.settled ?? null}
        onSettled={(settled) => {
          settle(entry.item, settled)
        }}
        onOpen={() => {
          drop(entry.key)
          if (entry.item.notice.kind === 'share') {
            navigate('settings', 'sharing')
          } else {
            navigate('agents', entry.item.taskId)
          }
        }}
        onDismiss={() => {
          dismiss(entry.key)
        }}
      />
    )
  }
  return (
    <ToastNoticeCard
      notice={entry.notice}
      layout={layout}
      onAct={(action) => {
        action.onClick()
        // Outside-click checks of open popovers run after this; the button must still be there.
        window.setTimeout(() => {
          settleToast(entry.key)
        }, 0)
      }}
      onDismiss={() => {
        dismiss(entry.key)
      }}
    />
  )
}
