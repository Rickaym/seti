import type { UsageReport } from '@seti/shared'
import { useState } from 'react'
import { Sparkline } from '@/components/Sparkline'
import { useCommandCatalog } from '@/hooks/useCommandCatalog'
import { useCurrentWorkspace } from '@/hooks/useWorkspaces'
import { AccountsSection } from '@/panels/usage/AccountsSection'
import { AgentsCard, HoursCard, SkillsCard } from '@/panels/usage/AgentCards'
import { AsksCard, ServersCard, ToolsCard } from '@/panels/usage/ToolCards'
import { ALL_WORKSPACES, UsageFilters } from '@/panels/usage/UsageFilters'
import { countLabel, shareLabel } from '@/panels/usage/format'
import { useUsage, type UsageFilter } from '@/panels/usage/useUsage'
import { SettingsBody, SettingsHeader } from './layout'

const DAY_MS = 24 * 60 * 60 * 1000
const BACKFILLING = 'Counting the transcripts stored before this page existed; earlier days grow until it ends.'

function Summary({ report }: { report: UsageReport }) {
  const points = report.daily.map((value, i) => ({
    at: new Date(Date.parse(report.from) + i * DAY_MS).toISOString().slice(0, 10),
    value,
  }))
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <span>
        <span className="font-semibold tabular-nums">{countLabel(report.calls)}</span> calls,{' '}
        <span className="tabular-nums">{shareLabel(report.errors, report.calls)}</span> errors
      </span>
      <span className="text-xs text-muted-foreground">
        {report.from} to {report.to}
      </span>
      <Sparkline label="Calls per day" points={points} format={(v) => `${countLabel(v)} calls`} when={(at) => at} />
    </div>
  )
}

function Report({ report, onPick }: { report: UsageReport; onPick: (agent: { id: string; name: string }) => void }) {
  const { commands } = useCommandCatalog('/commands', true)
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <ToolsCard title="Top tools" rows={report.tools} empty="No tool calls in this range." />
      <ServersCard servers={report.servers} />
      <SkillsCard skills={report.skills} catalogue={commands} />
      <ToolsCard title="Seti's tools" rows={report.seti} empty="No agent used Seti's tools in this range." />
      <AgentsCard agents={report.agents} onPick={onPick} />
      <AsksCard rows={report.asks} />
      <HoursCard hours={report.hours} />
    </div>
  )
}

/** The last 30 days in the workspace this device shows; Custom starts from the same days. */
function initialFilter(): Omit<UsageFilter, 'workspace'> & { workspace: string | null } {
  const now = Date.now()
  return {
    range: '30',
    from: new Date(now - 29 * DAY_MS).toISOString().slice(0, 10),
    to: new Date(now).toISOString().slice(0, 10),
    workspace: null,
    agent: null,
  }
}

/** Account limits, then which tools, MCP servers and skills agents used, as Seti counts them. */
export function UsagePage() {
  const { workspaces, currentId } = useCurrentWorkspace()
  const [chosen, setChosen] = useState(initialFilter)
  const filter: UsageFilter = { ...chosen, workspace: chosen.workspace ?? currentId ?? ALL_WORKSPACES }
  const { report, error, valid } = useUsage(filter)
  return (
    <SettingsBody
      header={
        <SettingsHeader
          title="Usage"
          description="The limits of every account agents sign in with, then which tools, MCP servers and skills agents use, counted as they work. Names and counts only; Seti never stores what a call was given or returned."
        />
      }
    >
      <AccountsSection />
      <UsageFilters filter={filter} workspaces={workspaces} onChange={setChosen} />
      {error !== null && (
        <div className="mb-4 border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}
      {!valid && <p className="text-sm text-muted-foreground">Pick a start day on or before the end day.</p>}
      {valid && report === null && error === null && <p className="text-sm text-muted-foreground">Loading...</p>}
      {report !== null && (
        <>
          {report.backfilling && <p className="mb-3 text-xs text-muted-foreground">{BACKFILLING}</p>}
          {report.calls === 0 && report.skills.length === 0 ? (
            <p className="text-sm text-muted-foreground">No tool calls counted in this range.</p>
          ) : (
            <>
              <Summary report={report} />
              <Report
                report={report}
                onPick={(agent) => {
                  setChosen({ ...filter, agent })
                }}
              />
            </>
          )}
        </>
      )}
    </SettingsBody>
  )
}
