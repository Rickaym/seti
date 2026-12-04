import type { ModDocuments } from '@seti/mod-api'
import { emptyDrawing } from './scene.js'

/** One of the user's drawings as the list shows it. */
export interface DrawingCard {
  id: string
  name: string
  /** A small PNG of the drawing as a data URL, or null before its first save. */
  preview: string | null
  updated_at: string
}

/** A drawing opened to draw on: its text and the hash a save names as its base. */
export interface OpenDrawing {
  id: string
  name: string
  text: string
  hash: string
}

/** What a new drawing may start from, such as a copy of a file or an undone delete. */
export interface DrawingStart {
  name?: string | undefined
  text?: string | undefined
  preview?: string | null | undefined
}

export const NAME_MAX = 80
/** A preview larger than this is left out rather than stored. */
const PREVIEW_MAX = 96 * 1024

const sceneKey = (id: string) => `scene/${id}`
const cardKey = (id: string) => `card/${id}`

interface Card {
  name: string
  preview: string | null
}

const cardOf = (text: string): Card => {
  const value = JSON.parse(text) as Partial<Card>
  return { name: typeof value.name === 'string' ? value.name : 'Drawing', preview: value.preview ?? null }
}

/** A name of one line and at most NAME_MAX characters; empty when nothing is left. */
const cleanName = (name: string) => name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX)

const previewOf = (preview: string | null | undefined) =>
  typeof preview === 'string' && preview.startsWith('data:image/png;base64,') && preview.length <= PREVIEW_MAX
    ? preview
    : null

/** "Drawing N", one past the highest such number in the list. */
function nextName(cards: readonly DrawingCard[]): string {
  const numbers = cards.map((card) => Number(/^Drawing (\d+)$/.exec(card.name)?.[1] ?? 0))
  return `Drawing ${String(Math.max(0, ...numbers) + 1)}`
}

/** The user's drawings in the mod's documents: a scene and a card (name, preview) each. */
export function drawingsOf(docs: ModDocuments) {
  const card = async (id: string): Promise<Card | null> => {
    const found = await docs.get(cardKey(id))
    return found === null ? null : cardOf(found.text)
  }
  const writeCard = async (id: string, value: Card) => docs.put(cardKey(id), JSON.stringify(value))

  const list = async (): Promise<DrawingCard[]> => {
    const metas = await docs.list('card/')
    const cards = await Promise.all(
      metas.map(async (meta) => {
        const id = meta.key.slice('card/'.length)
        const found = await card(id)
        return found === null ? [] : [{ id, ...found, updated_at: meta.updated_at }]
      }),
    )
    return cards.flat()
  }

  const create = async (start: DrawingStart = {}): Promise<DrawingCard> => {
    const id = crypto.randomUUID()
    const given = cleanName(start.name ?? '')
    const name = given === '' ? nextName(await list()) : given
    await docs.put(sceneKey(id), start.text ?? emptyDrawing(), null)
    await writeCard(id, { name, preview: previewOf(start.preview) })
    const made = (await list()).find((entry) => entry.id === id)
    if (made === undefined) {
      throw new Error('The new drawing was not kept')
    }
    return made
  }

  return {
    list,
    create,
    open: async (id: string): Promise<OpenDrawing | null> => {
      const [scene, found] = await Promise.all([docs.get(sceneKey(id)), card(id)])
      return scene === null || found === null ? null : { id, name: found.name, text: scene.text, hash: scene.hash }
    },
    /** Saves over the version `base` names; the hash is null when another device saved since. */
    save: async (id: string, text: string, base: string | null, preview?: string | null) => {
      const found = await card(id)
      if (found === null) {
        return { hash: null }
      }
      const hash = await docs.put(sceneKey(id), text, base)
      if (hash !== null && preview !== undefined) {
        await writeCard(id, { ...found, preview: previewOf(preview) })
      }
      return { hash }
    },
    rename: async (id: string, name: string): Promise<boolean> => {
      const found = await card(id)
      const clean = cleanName(name)
      if (found === null || clean === '') {
        return false
      }
      await writeCard(id, { ...found, name: clean })
      return true
    },
    copy: async (id: string): Promise<DrawingCard | null> => {
      const [scene, found] = await Promise.all([docs.get(sceneKey(id)), card(id)])
      if (scene === null || found === null) {
        return null
      }
      return create({ name: cleanName(`${found.name} copy`), text: scene.text, preview: found.preview })
    },
    remove: async (id: string): Promise<void> => {
      await docs.delete(cardKey(id))
      await docs.delete(sceneKey(id))
    },
  }
}
