import type { DoctorCheck, DoctorItem, DoctorPlace, DoctorReport, SetupKey } from '@seti/shared'
import type { Check } from './doctor.js'

/** Each first-day item's words on the Home card and the page that fixes it. */
const SETUP_ITEMS: Readonly<Record<SetupKey, { label: string; place: DoctorPlace }>> = {
  runtime: { label: 'Claude', place: 'runtimes' },
  github: { label: 'GitHub', place: 'doctor' },
  passkey: { label: 'Passkey', place: 'signin' },
  push: { label: 'Push', place: 'notifications' },
  'first-agent': { label: 'First agent', place: 'start' },
  canary: { label: 'Sandbox', place: 'sandbox' },
  backup: { label: 'Backup', place: 'storage' },
  disk: { label: 'Disk', place: 'storage' },
  access: { label: 'Access', place: 'doctor' },
}

/** A section's name without its note, such as "Node" for "Node (SETI_NODE=split)". */
function sectionLabel(section: string): string {
  const at = section.indexOf(' (')
  return at < 0 ? section : section.slice(0, at)
}

const slug = (text: string) =>
  sectionLabel(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((part) => part !== '')
    .join('-')

const RANK: Readonly<Record<DoctorItem['state'], number>> = { fail: 0, warn: 1 }

function withIds(checks: readonly Check[]): DoctorCheck[] {
  const seen = new Map<string, number>()
  return checks.map((check) => {
    const n = (seen.get(check.section) ?? 0) + 1
    seen.set(check.section, n)
    const id = check.key ?? `${slug(check.section)}-${String(n)}`
    return { id, section: check.section, state: check.state, label: check.label, fix: check.fix ?? null }
  })
}

/**
 * What the Home card lists: a first-day check that warns or fails, by its own item, and a section
 * with a failing host check, which the Doctor list explains. Info is never listed, so an off or
 * least-privilege state stays off the card.
 */
function missingItems(checks: readonly Check[]): DoctorItem[] {
  const items: DoctorItem[] = []
  const failing = new Map<string, Check[]>()
  for (const check of checks) {
    if (check.key !== undefined && (check.state === 'warn' || check.state === 'fail')) {
      items.push({ id: check.key, ...SETUP_ITEMS[check.key], reason: check.label, state: check.state })
    } else if (check.key === undefined && check.state === 'fail') {
      failing.set(check.section, [...(failing.get(check.section) ?? []), check])
    }
  }
  for (const [section, found] of failing) {
    const more = found.length > 1 ? ` (and ${String(found.length - 1)} more)` : ''
    const reason = `${found[0]?.label ?? ''}${more}`
    items.push({ id: `section-${slug(section)}`, label: sectionLabel(section), reason, state: 'fail', place: 'doctor' })
  }
  return items.sort((a, b) => RANK[a.state] - RANK[b.state])
}

/** The doctor's findings as the route serves them, with what the install still needs. */
export function mapChecks(checks: readonly Check[], checkedAt: string): DoctorReport {
  return { checked_at: checkedAt, checks: withIds(checks), missing: missingItems(checks) }
}
