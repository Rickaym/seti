import type { ModManifest } from '@seti/shared'
import { audit } from '../audit.js'
import { modData } from '../store/mods.js'

/**
 * Deletes the storage keys a boolean setting `forgets` once it is saved off, whether the mod runs
 * or not, and records which keys went, never their values.
 */
export async function forgetTurnedOff(manifest: ModManifest, saved: Readonly<Record<string, unknown>>): Promise<void> {
  for (const [name, value] of Object.entries(saved)) {
    const field = manifest.contributes.settings[name]
    if (value !== false || field?.type !== 'boolean' || field.forgets === undefined) {
      continue
    }
    const held: string[] = []
    for (const key of field.forgets) {
      if ((await modData.get(manifest.id, key)) !== null) {
        await modData.delete(manifest.id, key)
        held.push(key)
      }
    }
    if (held.length > 0) {
      await audit.record({
        actor: 'user',
        kind: 'mod.data_forgotten',
        subject_type: 'mod',
        subject_id: manifest.id,
        summary: `Forgot what the ${manifest.name} mod kept for ${field.title}, since it is off`,
        detail: { mod: manifest.id, setting: name, keys: held },
      })
    }
  }
}
