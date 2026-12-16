import type { ModManifest } from '@seti/shared'
import { audit } from '../audit.js'
import { HttpError } from '../http.js'
import { modData } from '../store/mods.js'

/**
 * Deletes the storage keys a boolean setting `forgets` once it is saved off, whether the mod runs
 * or not, and records which keys went, or that the delete failed, never their values. The audit
 * names whoever saved it: the user, the EA or an agent.
 */
export async function forgetTurnedOff(manifest: ModManifest, saved: Readonly<Record<string, unknown>>): Promise<void> {
  for (const [name, value] of Object.entries(saved)) {
    const field = manifest.contributes.settings[name]
    if (value !== false || field?.type !== 'boolean' || field.forgets === undefined) {
      continue
    }
    const subject = { subject_type: 'mod', subject_id: manifest.id } as const
    let gone: string[]
    try {
      gone = await modData.deleteKeys(manifest.id, field.forgets)
    } catch {
      await audit.record({
        actor: 'user',
        kind: 'mod.data_forget_failed',
        ...subject,
        summary: `Could not forget what the ${manifest.name} mod kept for ${field.title}`,
        detail: { mod: manifest.id, setting: name, keys: field.forgets },
      })
      throw new HttpError(
        500,
        `Saved ${field.title} off, but Seti could not delete what the ${manifest.name} mod kept for it; turn it on and off again`,
      )
    }
    if (gone.length > 0) {
      await audit.record({
        actor: 'user',
        kind: 'mod.data_forgotten',
        ...subject,
        summary: `Forgot what the ${manifest.name} mod kept for ${field.title}, since it is off`,
        detail: { mod: manifest.id, setting: name, keys: gone },
      })
    }
  }
}
