import { CircleArrowUp } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { useWhatsNew } from './mod-context'
import { noticeText, releaseNotice } from './release-notice'

const ABOUT = '#settings/about'

/** A quiet status item while a newer release waits and the user has not dismissed its notice. */
export function ReleaseItem() {
  const { api, status } = useWhatsNew()
  const { StatusItem, StatusHint } = api.kit
  const data = useSyncExternalStore(status.subscribe, status.getSnapshot).data
  const notice = releaseNotice(data?.update ?? null, data?.dismissed_release ?? null)
  if (notice === null) {
    return null
  }
  return (
    <StatusItem
      label={noticeText(notice)}
      name="Newer Seti"
      tooltip={
        <StatusHint title={noticeText(notice)}>
          <span>Open About for what it brings and the command that upgrades.</span>
        </StatusHint>
      }
      onClick={() => {
        window.location.hash = ABOUT
      }}
    >
      <CircleArrowUp aria-hidden className="size-3.5" />
      <span>
        Seti {notice.version}
        {notice.upgradeNotes ? ', upgrade notes' : ' is out'}
      </span>
    </StatusItem>
  )
}
