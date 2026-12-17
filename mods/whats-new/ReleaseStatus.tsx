import type { SetiRelease, SetiReleaseNotes, SetiUpdate } from '@seti/mod-api'
import { CircleArrowUp, CircleCheck, ExternalLink, EyeOff } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { CommandBlock } from './CommandBlock'
import { errorText, useWhatsNew } from './mod-context'
import { releaseNotice } from './release-notice'

const LINK = 'relative inline-flex touch-hit items-center gap-1 underline underline-offset-2'

/** One list of lines from a release's notes: text from the network, drawn as Markdown. */
function NoteList({ title, items }: { title: string; items: readonly { key: string; text: string; tag?: string }[] }) {
  const { Markdown } = useWhatsNew().api.kit
  return (
    <section aria-label={title} className="space-y-1">
      <h4 className="font-medium text-foreground">{title}</h4>
      <ul className="space-y-1 pl-1">
        {items.map((item) => (
          <li key={item.key} className="flex min-w-0 gap-2">
            {item.tag !== undefined && <span className="shrink-0 font-mono text-muted-foreground">{item.tag}</span>}
            <Markdown text={item.text} className="min-w-0 text-xs leading-5" />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Upgrade notes of every release first, tagged with their version, then each release's changes. */
function ReleaseNotes({ notes, url }: { notes: readonly SetiReleaseNotes[] | null; url: string }) {
  if (notes === null || notes.every((entry) => entry.upgrade_notes.length + entry.changes.length === 0)) {
    return (
      <p className="text-muted-foreground">
        Seti could not read what this release brings.{' '}
        <a href={url} target="_blank" rel="noreferrer" className={LINK}>
          Release notes
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
      </p>
    )
  }
  const several = notes.length > 1
  const upgrade = notes.flatMap((entry) =>
    entry.upgrade_notes.map((text, at) => ({
      key: `${entry.version}-${String(at)}`,
      text,
      ...(several ? { tag: entry.version } : {}),
    })),
  )
  return (
    <div data-release-notes className="space-y-3">
      {upgrade.length > 0 && <NoteList title="Upgrade notes" items={upgrade} />}
      {notes.flatMap((entry) =>
        entry.changes.map((group) => (
          <NoteList
            key={`${entry.version}-${group.title}`}
            title={several ? `${group.title} in ${entry.version}` : group.title}
            items={group.items.map((text, at) => ({ key: String(at), text }))}
          />
        )),
      )}
    </div>
  )
}

/** Dismisses the notice of this release, for every device of the user, until a newer one. */
function DismissButton({ version }: { version: string }) {
  const { api, status } = useWhatsNew()
  const { Button, Hint } = api.kit
  const [busy, setBusy] = useState(false)
  const dismiss = () => {
    setBusy(true)
    api
      .request('POST', '/dismiss', { version })
      .then(status.refresh)
      .catch((e: unknown) => {
        api.kit.fail('Seti did not dismiss the notice', errorText(e))
      })
      .finally(() => {
        setBusy(false)
      })
  }
  return (
    <Hint text="Hide the notice until a newer release is out">
      <Button variant="outline" size="xs" disabled={busy} onClick={dismiss} className="max-md:min-h-11">
        <EyeOff aria-hidden />
        Dismiss
      </Button>
    </Hint>
  )
}

function Available({ update, release }: { update: SetiUpdate; release: SetiRelease }) {
  const { api, status } = useWhatsNew()
  const { SetiUpgrade } = api.kit
  const data = useSyncExternalStore(status.subscribe, status.getSnapshot).data
  const notice = releaseNotice(update, data?.dismissed_release ?? null)
  return (
    <div data-update="available" data-release={release.version} className="space-y-3 text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="flex min-w-0 items-start gap-2 text-foreground">
          <CircleArrowUp aria-hidden className="mt-px size-4 shrink-0 text-primary" />
          <span className="min-w-0 wrap-anywhere">
            Seti {release.version} is available
            <a href={release.url} target="_blank" rel="noreferrer" className={`${LINK} ml-2`}>
              Release
              <ExternalLink aria-hidden className="size-3.5" />
            </a>
          </span>
        </p>
        {notice !== null && <DismissButton version={notice.version} />}
      </div>
      <SetiUpgrade
        fallback={
          update.command === '' ? null : (
            <CommandBlock title="To upgrade, run this on the Seti host" command={update.command} />
          )
        }
      />
      <ReleaseNotes notes={release.notes} url={release.url} />
    </div>
  )
}

/** A release install's update: the newest release, Update or the command, and what it brings. */
export function ReleaseStatus({ update, release }: { update: SetiUpdate; release: SetiRelease }) {
  if (update.state === 'available') {
    return <Available update={update} release={release} />
  }
  return (
    <p data-update={update.state} className="flex items-start gap-2 text-xs text-muted-foreground">
      <CircleCheck aria-hidden className="mt-px size-4 shrink-0" />
      <span className="min-w-0 wrap-anywhere">Up to date: the latest release is Seti {release.version}</span>
    </p>
  )
}
