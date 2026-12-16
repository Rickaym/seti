import { createHash } from 'node:crypto'
import { DEFAULT_EMBEDDING_DIMENSIONS as EMBEDDING_DIMENSIONS } from '@seti/shared'
import type { Embedder } from './embeddings.js'

/** Words that share one dimension, so the fake embedder finds texts with no word in common. */
const TOPICS: Record<string, string> = { redact: 'privacy', mask: 'privacy', personal: 'privacy', pii: 'privacy' }

/** Bag-of-words vectors: one dimension per word or topic, normalised like OpenAI's. */
export const fakeEmbedder = (calls: string[][] = []): Embedder => ({
  embed: async (texts) => {
    calls.push([...texts])
    return Promise.resolve(
      texts.map((text) => {
        const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
        for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
          const topic = Object.keys(TOPICS).find((stem) => word.startsWith(stem))
          const key = topic === undefined ? word : (TOPICS[topic] ?? word)
          const slot = createHash('sha256').update(key).digest().readUInt32BE(0) % EMBEDDING_DIMENSIONS
          vector[slot] = (vector[slot] ?? 0) + 1
        }
        const norm = Math.hypot(...vector)
        return vector.map((value) => (norm === 0 ? 0 : value / norm))
      }),
    )
  },
})
