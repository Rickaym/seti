import { Hint } from '@/components/Hint'
import { useStorage } from '@/hooks/useStorage'
import { bytesLabel, sizeLabel } from '@/panels/resources/format'
import { BackupCard } from './BackupCard'
import { DisksSection } from './DisksSection'
import { OrphansCard } from './OrphansCard'
import { StorageAgentsCard } from './StorageAgentsCard'
import { StorageScheduleCard } from './StorageScheduleCard'
import { TrashCard } from './TrashCard'
import { SettingsBody, SettingsHeader } from './layout'

/** How far sizes are measured; every size shown is the last one measured, with its time. */
function MeasureNote({ measuring, unmeasured }: { measuring: boolean; unmeasured: number }) {
  if (unmeasured === 0 && !measuring) {
    return null
  }
  const text = unmeasured === 0 ? 'Updating sizes' : `${String(unmeasured)} not measured yet`
  return (
    <Hint text="Sizes fill in folder by folder, slowly so agents keep the disk; removing orphans does not wait for them">
      <span className="text-xs text-muted-foreground">{text}</span>
    </Hint>
  )
}

/** What each agent's folders take on disk, what Clean can free, and folders no agent owns. */
export function StoragePage() {
  const { data, error } = useStorage()
  return (
    <SettingsBody
      header={
        <SettingsHeader
          title="Storage"
          description="What each agent's folders take on disk, what a reinstall or build can make again, folders no agent owns, and where backups go."
        />
      }
    >
      {error !== null && (
        <div className="mb-4 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {data === undefined ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : (
        <div className="space-y-4">
          <section aria-label="Totals" className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
            <span>
              <span className="font-semibold tabular-nums">
                {sizeLabel({ bytes: data.total_bytes, capped: data.total_capped })}
              </span>{' '}
              in agents' folders and the trash
            </span>
            <span>
              <span className="font-semibold tabular-nums">{bytesLabel(data.rebuildable_bytes)}</span> rebuildable
            </span>
            {data.trash_bytes > 0 && (
              <span>
                <span className="font-semibold tabular-nums">{bytesLabel(data.trash_bytes)}</span> in the trash
              </span>
            )}
            {data.nightly_freed_week_bytes > 0 && (
              <Hint text="What the nightly clean freed in the last 7 days: finished clones, idle /tmp entries, caches and rebuildable folders">
                <span>
                  Nightly clean freed{' '}
                  <span className="font-semibold tabular-nums">{bytesLabel(data.nightly_freed_week_bytes)}</span> this
                  week
                </span>
              </Hint>
            )}
            {data.mod_documents_bytes > 0 && (
              <span>
                <span className="font-semibold tabular-nums">{bytesLabel(data.mod_documents_bytes)}</span> in mods'
                documents
              </span>
            )}
            <MeasureNote measuring={data.measuring} unmeasured={data.unmeasured} />
          </section>
          <DisksSection health={data.health} docker={data.docker} />
          <StorageScheduleCard schedule={data.schedule} />
          <BackupCard />
          <StorageAgentsCard agents={data.agents} />
          <OrphansCard orphans={data.orphans} removal={data.removal} />
          <TrashCard />
        </div>
      )}
    </SettingsBody>
  )
}
