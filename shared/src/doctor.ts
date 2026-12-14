import { z } from 'zod'

/** How one doctor check stands: in place, worth knowing, worth a look, or blocking. */
export const DOCTOR_STATES = ['ok', 'info', 'warn', 'fail'] as const
export type DoctorState = (typeof DOCTOR_STATES)[number]

/**
 * The checks the first-day card names on their own, each with the page that fixes it: a
 * signed-in runtime, GitHub for watching PRs, a passkey on a public hostname, push, the first
 * agent, the launch canary, backup and disk floor the status bar already shows, and Cloudflare
 * Access with no email list of Seti's own.
 */
export const SETUP_KEYS = [
  'runtime',
  'github',
  'passkey',
  'push',
  'first-agent',
  'canary',
  'backup',
  'disk',
  'access',
] as const
export type SetupKey = (typeof SETUP_KEYS)[number]

/** Where in Seti a missing item is fixed: a settings page, the start page, or the Doctor list. */
export const DOCTOR_PLACES = ['runtimes', 'signin', 'notifications', 'storage', 'sandbox', 'start', 'doctor'] as const
export type DoctorPlace = (typeof DOCTOR_PLACES)[number]

const doctorCheck = z.object({
  /** The setup key, or the section and its place in it, such as `sandbox-2`. */
  id: z.string(),
  section: z.string(),
  state: z.enum(DOCTOR_STATES),
  label: z.string(),
  /** The command or step that fixes it; null when nothing needs fixing. */
  fix: z.string().nullable(),
})
export type DoctorCheck = z.infer<typeof doctorCheck>

const doctorItem = z.object({
  /** A setup key, or `section-<slug>` for a section with a failing check. */
  id: z.string(),
  /** One or two words. */
  label: z.string(),
  reason: z.string(),
  state: z.enum(['warn', 'fail']),
  place: z.enum(DOCTOR_PLACES),
})
export type DoctorItem = z.infer<typeof doctorItem>

/** Every check `seti doctor` makes that the server can, and what the install still needs. */
export const doctorReportSchema = z.object({
  /** When the host checks last ran; the setup checks are read on every request. */
  checked_at: z.string(),
  checks: z.array(doctorCheck),
  /** Only what is missing or failing; an off or least-privilege state is never here. */
  missing: z.array(doctorItem),
})
export type DoctorReport = z.infer<typeof doctorReportSchema>
