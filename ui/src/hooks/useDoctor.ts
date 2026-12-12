import { doctorReportSchema, type DoctorReport } from '@seti/shared'
import { apiPost } from '@/api'
import { usePolled } from '@/hooks/usePolled'
import { demoResetsAt } from '@/lib/demo'
import { createPolledResource, type PolledResource, type PolledState } from '@/lib/polled'

const IDLE: PolledState<DoctorReport> = { data: undefined, error: null, lastOk: null }

/** The public demo runs no programs, so it has no doctor to ask. */
const NO_DOCTOR: PolledResource<DoctorReport> = {
  subscribe: () => () => undefined,
  getSnapshot: () => IDLE,
  refresh: () => undefined,
}

let resource: PolledResource<DoctorReport> | null = null

function doctorResource(): PolledResource<DoctorReport> {
  resource ??=
    demoResetsAt() === null ? createPolledResource('/system/doctor', 60_000, { schema: doctorReportSchema }) : NO_DOCTOR
  return resource
}

/** The doctor's checks and what the install still needs, as `seti doctor` finds them. */
export function useDoctor(): PolledState<DoctorReport> {
  return usePolled(doctorResource())
}

/** Runs the host checks again now, then reads the new report. */
export async function recheckDoctor(): Promise<void> {
  await apiPost<DoctorReport>('/system/doctor')
  doctorResource().refresh()
}
