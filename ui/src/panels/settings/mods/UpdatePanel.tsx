import { shortModHash, type ModInfo, type ModInstallInfo, type ModList } from '@seti/shared'
import { Download, RefreshCw, SkipForward, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { refreshMods } from '@/hooks/useMods'
import { withStepUp } from '@/lib/passkeys'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { CALM_FRAME } from '@/panels/settings/card-style'
import { ConsentLine } from './ConsentView'
import { UpdateChangelog, UpdateFiles } from './UpdateReview'
import { allBound, pendingNote, type Bindings } from './install-state'

/** Runs a lifecycle call with a passkey step-up when asked, and says what Seti answered. */
function useRun() {
  const [busy, setBusy] = useState(false)
  const run = async (what: string, call: () => Promise<unknown>) => {
    setBusy(true)
    try {
      const result = await withStepUp(call)
      const message = (result as { message?: unknown } | null)?.message
      if (typeof message === 'string') {
        toast.success(message)
      }
    } catch (e) {
      toast.error(`Seti did not ${what}`, { description: errorText(e) })
    } finally {
      setBusy(false)
      refreshMods()
    }
  }
  return { busy, run }
}

/** A waiting update: what it asks for, the files it changes, the connections it needs, the choice. */
export function PendingUpdate({ mod, install }: { mod: ModInfo; install: ModInstallInfo }) {
  const { busy, run } = useRun()
  const [bindings, setBindings] = useState<Bindings>({})
  const pending = install.pending
  if (pending === null) {
    return null
  }
  const base = `/mod-admin/mods/${mod.id}`
  return (
    <section aria-label="Pending update" className="space-y-2 border border-primary/40 bg-primary/5 p-3 rounded-[1rem]">
      <p className="text-sm font-medium">{pendingNote(pending)}</p>
      <p className="text-muted-foreground">
        It runs only after you press Update; the version you have keeps running until then.
      </p>
      {pending.changes.length === 0 ? (
        <p className="text-muted-foreground">It asks for nothing new.</p>
      ) : (
        <ul aria-label="What the update changes" className="list-disc space-y-0.5 pl-4">
          {pending.changes.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
      )}
      {pending.bindings.length > 0 && (
        <ul className="space-y-2">
          {pending.bindings.map((line) => (
            <ConsentLine
              key={line.capability.name}
              line={line}
              bindings={bindings}
              onBind={(variable, id) => {
                setBindings((was) => ({ ...was, [variable]: id }))
              }}
            />
          ))}
        </ul>
      )}
      <UpdateFiles
        key={pending.hash}
        modId={mod.id}
        title={`${mod.display_name} ${pending.version}`}
        pending={pending}
      />
      <UpdateChangelog modId={mod.id} hash={pending.hash} />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy || !allBound(pending.bindings, bindings)}
          onClick={() =>
            void run('update the mod', async () =>
              apiPost<ModList>(`${base}/update/apply`, { hash: pending.hash, connections: bindings }),
            )
          }
        >
          <Download />
          Update
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() =>
            void run('skip the update', async () => apiPost(`${base}/update/skip`, { hash: pending.hash }))
          }
        >
          <SkipForward />
          Skip
        </Button>
      </div>
    </section>
  )
}

/** How a third-party mod updates, and its kept versions to roll back to. */
export function UpdateSettings({ mod, install }: { mod: ModInfo; install: ModInstallInfo }) {
  const { busy, run } = useRun()
  const base = `/mod-admin/mods/${mod.id}`
  return (
    <div className="space-y-3">
      {install.source_kind !== 'dev' && (
        <Hint text={install.source_kind === 'git' ? `Check ${install.track ?? ''} for a commit` : 'Update from folder'}>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run('check for an update', async () => apiPost(`${base}/update/check`, {}))}
          >
            <RefreshCw />
            Check
          </Button>
        </Hint>
      )}
      {install.versions.length === 0 ? (
        <p className="text-muted-foreground">Seti keeps no earlier version to roll back to yet.</p>
      ) : (
        <ul aria-label="Kept versions" className={cn('border border-border', CALM_FRAME)}>
          {install.versions.map((version) => (
            <li
              key={version.hash}
              className="flex items-center justify-between gap-2 border-b border-border px-3 py-2 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="font-medium">{version.version}</span>{' '}
                <span className="text-muted-foreground">{shortModHash(version.hash)}</span>
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void run('roll the mod back', async () => apiPost(`${base}/rollback`, { hash: version.hash }))
                }
              >
                <Undo2 />
                Roll back
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
