import type { ModDocuments } from '@seti/mod-api'

/** A drawing kept in the mod's store by version 2.0.0, waiting to be saved as a file. */
export interface RecoveredDrawing {
  id: string
  name: string
  updated_at: string
}

const sceneKey = (id: string) => `scene/${id}`
const cardKey = (id: string) => `card/${id}`

const nameOf = (card: string): string => {
  try {
    const value = JSON.parse(card) as { name?: unknown }
    return typeof value.name === 'string' && value.name.trim() !== '' ? value.name : 'Drawing'
  } catch {
    return 'Drawing'
  }
}

/**
 * The drawings version 2.0.0 kept in the mod's documents, each a scene and a card with its name.
 * They stay there until the user saves each one as a file, so none is lost on the way.
 */
export function recoveredOf(docs: ModDocuments) {
  return {
    list: async (): Promise<RecoveredDrawing[]> => {
      const scenes = new Set((await docs.list('scene/')).map((meta) => meta.key.slice('scene/'.length)))
      const named = await Promise.all(
        [...scenes].map(async (id) => {
          const card = await docs.get(cardKey(id))
          const scene = await docs.get(sceneKey(id))
          return scene === null
            ? []
            : [{ id, name: card === null ? 'Drawing' : nameOf(card.text), updated_at: scene.updated_at }]
        }),
      )
      return named.flat().toSorted((a, b) => b.updated_at.localeCompare(a.updated_at))
    },
    text: async (id: string): Promise<string | null> => (await docs.get(sceneKey(id)))?.text ?? null,
    /** Forgets a drawing once its file is saved. */
    remove: async (id: string): Promise<void> => {
      await docs.delete(cardKey(id))
      await docs.delete(sceneKey(id))
    },
  }
}
