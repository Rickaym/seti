import { DEFAULT_THEME, modScoped, type ThemeChoice } from '@seti/shared'
import { audit } from '../audit.js'
import { fromAgent, fromEa, refuseAtSelf, refuseMod } from '../ea-guard.js'
import { HttpError } from '../http.js'
import { DIRECT, type SettingsWrite } from '../settings-write.js'
import { userSettings } from '../store/user.js'
import { currentSettings } from '../user-settings.js'
import { modHost } from './bundled.js'

/** A theme Seti has: its own, or one a mod declares, with whether that mod runs now. */
export interface ThemeEntry {
  id: string
  title: string
  /** The mod's name; null for Seti's own. */
  mod: string | null
  on: boolean
  flavours: string[]
  accents: string[]
}

const DEFAULT_ENTRY: ThemeEntry = {
  id: DEFAULT_THEME,
  title: 'Default',
  mod: null,
  on: true,
  flavours: [],
  accents: [],
}

/** Seti's own theme and every theme a mod it has declares, on or off. */
export function themeEntries(): ThemeEntry[] {
  const declared = modHost.list().flatMap((mod) => {
    const manifest = mod.manifest
    return manifest === null
      ? []
      : manifest.contributes.themes.map((theme) => ({
          id: modScoped(manifest.id, theme.id),
          title: theme.title,
          mod: manifest.name,
          on: mod.disposers !== null,
          flavours: theme.flavours?.options.map((option) => option.id) ?? [],
          accents: theme.accents?.options.map((option) => option.id) ?? [],
        }))
  })
  return [DEFAULT_ENTRY, ...declared]
}

function optionProblem(theme: ThemeEntry, what: 'flavour' | 'accent', value: string | null): string | null {
  const offered = what === 'flavour' ? theme.flavours : theme.accents
  if (value === null || offered.length === 0 || offered.includes(value)) {
    return null
  }
  return `The ${theme.title} theme has no ${what} ${value}; it offers ${offered.join(', ')}`
}

/** The EA and agents pick only a theme the user can see now, with options it offers. */
function delegateProblem(theme: ThemeEntry, choice: ThemeChoice): string | null {
  if (!theme.on) {
    return `The ${theme.title} theme comes from the ${theme.mod ?? 'its'} mod, which is off; turn it on first`
  }
  return optionProblem(theme, 'flavour', choice.flavour) ?? optionProblem(theme, 'accent', choice.accent)
}

/** The audit line: the theme picked, or the look turned on or off when only the look changed. */
function changeSummary(title: string, before: ThemeChoice | null, after: ThemeChoice): string {
  const look = (choice: ThemeChoice | null) => choice?.look ?? 'calm'
  const sameTheme =
    before !== null && before.id === after.id && before.flavour === after.flavour && before.accent === after.accent
  if (sameTheme && look(before) !== look(after)) {
    return `Turned the Classic look ${look(after) === 'classic' ? 'on' : 'off'}`
  }
  return `Changed the theme to ${title}${look(after) === 'classic' ? ' with the Classic look' : ''}`
}

/** Keeps the theme for every device; the user may keep one whose mod is off, shown once it is on. */
export async function saveTheme(given: ThemeChoice, write: SettingsWrite = DIRECT): Promise<void> {
  refuseMod('change the theme')
  const theme = themeEntries().find((entry) => entry.id === given.id)
  if (theme === undefined) {
    throw new HttpError(400, `Seti has no theme ${given.id}`)
  }
  if (fromEa() || fromAgent()) {
    refuseAtSelf('change the theme')
    const problem = delegateProblem(theme, given)
    if (problem !== null) {
      throw new HttpError(409, problem)
    }
  }
  const before = (await currentSettings()).theme
  const { look = before?.look ?? 'calm', ...rest } = given
  const choice: ThemeChoice = look === 'classic' ? { ...rest, look } : rest
  await userSettings.setTheme(choice, write.db)
  await write.after(async () =>
    audit.record({
      actor: 'user',
      kind: 'system.theme_changed',
      subject_type: 'system',
      summary: changeSummary(theme.title, before, choice),
      detail: { theme: choice.id, flavour: choice.flavour, accent: choice.accent, look },
    }),
  )
}
