import { AUDIT_ACTOR_FILTERS, AUDIT_AREAS, type AuditActorFilter, type AuditArea } from '@seti/shared'
import { Search } from 'lucide-react'
import { OptionSelect } from '@/components/OptionSelect'
import { Input } from '@/components/ui/input'
import { AREA_LABELS, isArea } from './format'

const ALL = 'all'

const isActor = (value: string): value is AuditActorFilter => (AUDIT_ACTOR_FILTERS as readonly string[]).includes(value)

export function AuditFilters({
  area,
  actor,
  search,
  onArea,
  onActor,
  onSearch,
}: {
  area: AuditArea | null
  actor: AuditActorFilter | null
  search: string
  onArea: (area: AuditArea | null) => void
  onActor: (actor: AuditActorFilter | null) => void
  onSearch: (text: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <OptionSelect
        label="Area"
        size="sm"
        className="w-44"
        value={area ?? ALL}
        choices={[
          { value: ALL, label: 'All areas' },
          ...AUDIT_AREAS.map((value) => ({ value, label: AREA_LABELS[value] })),
        ]}
        onChange={(value) => {
          onArea(isArea(value) ? value : null)
        }}
      />
      <OptionSelect
        label="Actor"
        size="sm"
        className="w-36"
        value={actor ?? ALL}
        choices={[
          { value: ALL, label: 'All actors' },
          ...AUDIT_ACTOR_FILTERS.map((value) => ({ value, label: value })),
        ]}
        onChange={(value) => {
          onActor(isActor(value) ? value : null)
        }}
      />
      <div className="relative w-80">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label="Search audit log"
          placeholder="Search summaries, events and ids"
          className="h-7 pl-8"
          value={search}
          onChange={(e) => {
            onSearch(e.target.value)
          }}
        />
      </div>
    </div>
  )
}
