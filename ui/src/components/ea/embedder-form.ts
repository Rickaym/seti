import {
  DEFAULT_EMBEDDING_DIMENSIONS,
  DEFAULT_EMBEDDING_MODEL,
  type SearchEmbedder,
  type SearchEmbedderInput,
  type SearchEmbedderStatus,
} from '@seti/shared'

/** The base URL a new endpoint starts at; any OpenAI-compatible server replaces it. */
const STARTING_URL = 'https://api.openai.com/v1'

/** What the endpoint fields hold; the key box starts empty and is never filled from Seti. */
export interface EmbedderDraft {
  baseUrl: string
  model: string
  /** Digits, or empty for the model's own length. */
  dimensions: string
  key: string
}

/** The saved endpoint's fields, or what Seti embedded with before an endpoint could be set. */
export const draftOf = (stored: SearchEmbedder | null): EmbedderDraft =>
  stored === null
    ? {
        baseUrl: STARTING_URL,
        model: DEFAULT_EMBEDDING_MODEL,
        dimensions: String(DEFAULT_EMBEDDING_DIMENSIONS),
        key: '',
      }
    : {
        baseUrl: stored.base_url ?? STARTING_URL,
        model: stored.model,
        dimensions: stored.dimensions === null ? '' : String(stored.dimensions),
        key: '',
      }

/** The draft as the save and test routes take it; an empty key keeps the saved one. */
export const bodyOf = (draft: EmbedderDraft): SearchEmbedderInput => ({
  kind: 'endpoint',
  base_url: draft.baseUrl.trim(),
  model: draft.model.trim(),
  dimensions: draft.dimensions.trim() === '' ? null : Number(draft.dimensions.trim()),
  ...(draft.key.trim() === '' ? {} : { key: draft.key.trim() }),
})

/** True when the fields differ from what is saved, or a key was typed. */
export function isDirty(draft: EmbedderDraft, stored: SearchEmbedder | null): boolean {
  const saved = draftOf(stored)
  const fields = ['baseUrl', 'model', 'dimensions'] as const
  return stored === null || draft.key !== '' || fields.some((field) => draft[field].trim() !== saved[field])
}

/** Where conversation text goes to build the index, in one sentence. */
export function privacyText(status: SearchEmbedderStatus): string {
  if (status.host === null) {
    return 'With no endpoint, no conversation text leaves this machine.'
  }
  if (status.local) {
    return `The endpoint is on this machine (${status.host}), so conversation text stays here.`
  }
  return `To build the index, conversation text with credentials removed is sent to ${status.host}.`
}

/** The endpoint in force: its model, host and vector length, and where it comes from. */
export function inUseText(status: SearchEmbedderStatus): string {
  if (status.host === null || status.model === null) {
    return 'None'
  }
  const from = status.source === 'host' ? ", from the host's OpenAI key" : ''
  return `${status.model} at ${status.host}, ${String(status.length ?? 0)} numbers${from}`
}
