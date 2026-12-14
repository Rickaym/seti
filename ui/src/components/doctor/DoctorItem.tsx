import { Stethoscope } from 'lucide-react'
import { setDoctorOpen } from '@/components/doctor/doctor-places'
import { ItemHint, StatusBarItem } from '@/components/status-bar/StatusBarItem'
import { useDoctor } from '@/hooks/useDoctor'

const count = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`

/** The Doctor's entry among the health items: how the checks stand, and the full list on a click. */
export function DoctorItem() {
  const report = useDoctor().data
  if (report === undefined) {
    return null
  }
  const of = (state: string) => report.checks.filter((check) => check.state === state).length
  const summary = [
    count(of('ok'), 'check passes', 'checks pass'),
    count(of('warn'), 'warning', 'warnings'),
    count(of('fail'), 'failing', 'failing'),
  ].join(', ')
  return (
    <StatusBarItem
      label={`Doctor: ${summary}`}
      name="Doctor"
      tooltip={
        <ItemHint title="Doctor">
          <span>{summary}.</span>
          <span>Click for every check and its fix.</span>
        </ItemHint>
      }
      onClick={() => {
        setDoctorOpen(true)
      }}
    >
      <Stethoscope className="size-3.5" />
    </StatusBarItem>
  )
}
