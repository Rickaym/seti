import { manifestProblem, modManifest, type ModManifestInput } from '@seti/shared'
import { describe, expect, it } from 'vitest'

const base: ModManifestInput = {
  id: 'status-card',
  name: 'Status card',
  version: '1.0.0',
  seti: '^1.45',
  description: 'Shows what the owner is doing',
}

const card = { id: 'now', title: 'Now', where: 'sidebarCard' as const, phone: false }

const issue = (views: NonNullable<ModManifestInput['contributes']>['views']) => {
  const parsed = modManifest.safeParse({ ...base, contributes: { views } })
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'invalid')
}

const problem = (tier: 'bundled' | 'third-party', views: NonNullable<ModManifestInput['contributes']>['views']) =>
  manifestProblem(modManifest.parse({ ...base, contributes: { views } }), tier, new Set())

describe('the sidebar card place', () => {
  it('takes one card from a bundled mod, beside its other views', () => {
    const page = { id: 'page', title: 'Status', where: 'section' as const, phone: true }
    expect(issue([card, page])).toBeNull()
    expect(problem('bundled', [card, page])).toBeNull()
  })

  it('refuses a second card from one mod', () => {
    expect(issue([card, { ...card, id: 'later' }])).toBe('A mod places at most one view in sidebarCard')
  })

  it('refuses a card marked for the phone, which never shows one', () => {
    expect(issue([{ ...card, phone: true }])).toBe(
      'A sidebar card never shows on a phone; set phone to false and give the phone a section',
    )
  })

  it('refuses a card from a third-party mod, with its reason', () => {
    expect(problem('third-party', [{ ...card, entry: 'card.html' }])).toBe(
      "Only mods bundled with Seti may add a sidebar card, which sits in Seti's own sidebar",
    )
  })
})
