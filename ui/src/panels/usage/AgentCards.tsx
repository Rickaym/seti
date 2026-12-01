import type { ComposerCommand, UsageAgent, UsageSkill } from '@seti/shared'
import { Hint } from '@/components/Hint'
import { SettingsCard } from '@/panels/settings/layout'
import { UsageTable, type UsageColumn } from './UsageTable'
import { countLabel, localHours, share, shareLabel } from './format'

const skillColumns: UsageColumn<UsageSkill>[] = [
  {
    key: 'name',
    label: 'Skill',
    value: (row) => row.name,
    render: (row) => <span className="font-mono wrap-anywhere">{row.name}</span>,
  },
  { key: 'agent', label: 'By agent', value: (row) => row.by_agent },
  { key: 'user', label: 'By you', value: (row) => row.by_user },
  { key: 'agents', label: 'Agents', value: (row) => row.agents, wide: true },
]

/** Skills by how they started, leaving out the built-in commands the user typed. */
export function SkillsCard({
  skills,
  catalogue,
}: {
  skills: readonly UsageSkill[]
  catalogue: readonly ComposerCommand[] | null
}) {
  const builtin = new Set(catalogue?.filter((command) => command.builtin).map((command) => command.name))
  const used = skills.filter((skill) => skill.by_agent > 0 || !builtin.has(skill.name))
  const names = new Set(used.map((skill) => skill.name))
  const unused = (catalogue ?? []).filter((command) => !command.builtin && !names.has(command.name))
  return (
    <SettingsCard title="Skills">
      {used.length === 0 ? (
        <p className="px-3 py-2 text-muted-foreground">No skills used in this range.</p>
      ) : (
        <UsageTable
          label="Skills"
          rows={used}
          columns={skillColumns}
          rowKey={(row) => row.name}
          bar={(row) => row.by_agent + row.by_user}
          sortBy="agent"
        />
      )}
      {unused.length > 0 && (
        <p className="border-t border-border px-3 py-2 text-muted-foreground wrap-anywhere">
          <span className="font-medium text-foreground">Installed but unused ({unused.length}):</span>{' '}
          {unused.map((command) => command.name).join(', ')}
        </p>
      )}
    </SettingsCard>
  )
}

const perDay = (row: UsageAgent) => (row.active_days === 0 ? 0 : row.calls / row.active_days)

/** Agents by calls, with calls per day they were active; a name narrows the page to that agent. */
export function AgentsCard({
  agents,
  onPick,
}: {
  agents: readonly UsageAgent[]
  onPick: (agent: { id: string; name: string }) => void
}) {
  const columns: UsageColumn<UsageAgent>[] = [
    {
      key: 'agent',
      label: 'Agent',
      value: (row) => row.agent,
      render: (row) => (
        <Hint text={`Show only ${row.agent}`}>
          <button
            type="button"
            className="text-left font-medium text-primary wrap-anywhere hover:underline pointer-coarse:min-h-11"
            onClick={() => {
              onPick({ id: row.task_id, name: row.agent })
            }}
          >
            {row.agent}
          </button>
        </Hint>
      ),
    },
    { key: 'calls', label: 'Calls', value: (row) => row.calls, render: (row) => countLabel(row.calls) },
    { key: 'day', label: 'Per day', value: perDay, render: (row) => countLabel(Math.round(perDay(row))) },
    {
      key: 'errors',
      label: 'Errors',
      value: (row) => share(row.errors, row.calls),
      render: (row) => shareLabel(row.errors, row.calls),
      wide: true,
    },
    { key: 'days', label: 'Days', value: (row) => row.active_days, wide: true },
  ]
  return (
    <SettingsCard title="Agents">
      {agents.length === 0 ? (
        <p className="px-3 py-2 text-muted-foreground">No agent made a call in this range.</p>
      ) : (
        <UsageTable
          label="Agents"
          rows={agents}
          columns={columns}
          rowKey={(row) => row.task_id}
          bar={(row) => row.calls}
          sortBy="calls"
        />
      )}
    </SettingsCard>
  )
}

const MARKS = [0, 6, 12, 18]

/** Calls by hour of the day on this device's clock. */
export function HoursCard({ hours }: { hours: readonly number[] }) {
  const local = localHours(hours, new Date().getTimezoneOffset())
  const top = Math.max(1, ...local)
  return (
    <SettingsCard title="By hour">
      <div className="px-3 py-2">
        <div role="img" aria-label="Calls by hour of the day" className="flex h-16 items-end gap-px">
          {local.map((calls, hour) => (
            <Hint key={hour} text={`${String(hour).padStart(2, '0')}:00, ${countLabel(calls)} calls`}>
              <span className="flex h-full flex-1 items-end">
                <span
                  className="block w-full bg-primary/60"
                  style={{ height: `${String(Math.max(2, (calls / top) * 100))}%` }}
                />
              </span>
            </Hint>
          ))}
        </div>
        <div className="mt-1 flex text-muted-foreground">
          {MARKS.map((hour) => (
            <span key={hour} className="flex-1">
              {String(hour).padStart(2, '0')}:00
            </span>
          ))}
        </div>
      </div>
    </SettingsCard>
  )
}
