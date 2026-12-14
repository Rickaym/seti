import type { DoctorCheck, DoctorState } from '@seti/shared'
import { CircleCheck, CircleX, Info, RefreshCw, SquareTerminal, Stethoscope, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { setDoctorOpen, useDoctorOpen } from '@/components/doctor/doctor-places'
import { useCommands } from '@/components/palette/useCommands'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useBusy } from '@/hooks/useBusy'
import { recheckDoctor, useDoctor } from '@/hooks/useDoctor'
import { relativeTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { startHomeTerminal } from '@/panels/tasks/drawer-home'
import { HomeTerminalDialog } from '@/panels/terminal/HomeTerminalDialog'

const MARKS: Readonly<Record<DoctorState, { icon: typeof Info; word: string; className: string }>> = {
  ok: { icon: CircleCheck, word: 'ok', className: 'text-muted-foreground' },
  info: { icon: Info, word: 'info', className: 'text-muted-foreground' },
  warn: { icon: TriangleAlert, word: 'warning', className: 'text-warning-text' },
  fail: { icon: CircleX, word: 'failing', className: 'text-destructive' },
}

function CheckRow({ check }: { check: DoctorCheck }) {
  const mark = MARKS[check.state]
  const Icon = mark.icon
  return (
    <li data-state={check.state} className="flex gap-2 py-1.5">
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', mark.className)} aria-label={mark.word} />
      <span className="grid min-w-0 gap-0.5">
        <span className="break-words">{check.label}</span>
        {check.fix !== null && check.state !== 'ok' && (
          <span className="break-words whitespace-pre-wrap text-muted-foreground">Fix: {check.fix}</span>
        )}
      </span>
    </li>
  )
}

/** The checks grouped by section, in the order the doctor made them. */
function sectionsOf(checks: readonly DoctorCheck[]): [string, DoctorCheck[]][] {
  const sections = new Map<string, DoctorCheck[]>()
  for (const check of checks) {
    sections.set(check.section, [...(sections.get(check.section) ?? []), check])
  }
  return [...sections]
}

function useDoctorCommand(): void {
  useCommands([
    {
      id: 'view.doctor',
      title: 'Doctor',
      icon: Stethoscope,
      group: 'View',
      keywords: 'seti doctor setup install checks first day missing health',
      run: () => {
        setDoctorOpen(true)
      },
    },
  ])
}

/** The list itself, which reads the report only while the dialog is open. */
function DoctorBody({ onTerminal }: { onTerminal: () => void }) {
  const { data, error } = useDoctor()
  const { busy, run } = useBusy()
  const recheck = async () => {
    await run(recheckDoctor)
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>Doctor</DialogTitle>
        <p className="text-muted-foreground">
          {data === undefined
            ? (error ?? 'Checking the install...')
            : `What seti doctor checks, as of ${relativeTime(data.checked_at)}.`}
        </p>
      </DialogHeader>
      <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4">
        {sectionsOf(data?.checks ?? []).map(([section, checks]) => (
          <section key={section} aria-label={section} className="border-b border-border py-2 last:border-b-0">
            <h3 className="font-semibold">{section}</h3>
            <ul>
              {checks.map((check) => (
                <CheckRow key={check.id} check={check} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      <DialogFooter>
        <Button
          variant="outline"
          className="max-md:h-11"
          onClick={() => {
            if (startHomeTerminal()) {
              setDoctorOpen(false)
              onTerminal()
            }
          }}
        >
          <SquareTerminal />
          Terminal
        </Button>
        <Button className="max-md:h-11" disabled={busy} onClick={() => void recheck()}>
          <RefreshCw className={cn(busy && 'animate-spin')} />
          Check again
        </Button>
      </DialogFooter>
    </>
  )
}

/** Every check `seti doctor` makes that the server can, passing ones included, with each fix. */
export function DoctorDialog() {
  const open = useDoctorOpen()
  const [terminal, setTerminal] = useState(false)
  useDoctorCommand()
  return (
    <>
      <Dialog open={open} onOpenChange={setDoctorOpen}>
        <DialogContent aria-describedby={undefined} className="flex max-h-[85dvh] flex-col gap-3 sm:max-w-xl">
          {open && (
            <DoctorBody
              onTerminal={() => {
                setTerminal(true)
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <HomeTerminalDialog open={terminal} onOpenChange={setTerminal} />
    </>
  )
}
