import {
  eaProviderHost,
  type EaApplied,
  type EaEffort,
  type EaModelApi,
  type EaProvider,
  type EaProviderInput,
  type EaProviderKind,
} from '@seti/shared'

/** What the Provider card's fields hold; the key box starts empty and is never filled from Seti. */
export interface ProviderDraft {
  kind: EaProviderKind
  api: EaModelApi
  baseUrl: string
  model: string
  effort: EaEffort
  key: string
}

/** The saved provider's fields, or a blank OpenAI one at the EA's own default effort. */
export const draftOf = (stored: EaProvider | null): ProviderDraft => ({
  kind: stored?.kind ?? 'openai',
  api: stored?.api ?? 'chat',
  baseUrl: stored?.base_url ?? '',
  model: stored?.model ?? '',
  effort: stored?.effort ?? 'none',
  key: '',
})

/** The draft as the save and test routes take it; an empty key keeps the saved one. */
export const bodyOf = (draft: ProviderDraft): EaProviderInput => ({
  kind: draft.kind,
  api: draft.api,
  base_url: draft.kind === 'endpoint' ? draft.baseUrl.trim() : null,
  model: draft.model.trim(),
  effort: draft.effort,
  ...(draft.key.trim() === '' ? {} : { key: draft.key.trim() }),
})

/** The host the draft's requests would go to, or null while its base URL does not parse. */
function draftHost(draft: ProviderDraft): string | null {
  const baseUrl = draft.kind === 'endpoint' ? draft.baseUrl.trim() : null
  if (baseUrl !== null && !URL.canParse(baseUrl)) {
    return null
  }
  return eaProviderHost({ kind: draft.kind, base_url: baseUrl })
}

/** True when the saved key cannot serve the draft: none is saved, or it is for another host. */
export function needsKey(draft: ProviderDraft, stored: EaProvider | null): boolean {
  if (draft.key.trim() !== '') {
    return false
  }
  return stored?.key_set !== true || draftHost(draft) !== eaProviderHost(stored)
}

/** True when the fields differ from what is saved, or a key was typed. */
export function isDirty(draft: ProviderDraft, stored: EaProvider | null): boolean {
  const saved = draftOf(stored)
  const fields = ['kind', 'api', 'model', 'effort'] as const
  const baseChanged = draft.kind === 'endpoint' && draft.baseUrl.trim() !== saved.baseUrl
  return draft.key !== '' || baseChanged || fields.some((field) => draft[field] !== saved[field])
}

/** One line on what the EA did with a saved or removed provider. */
export function appliedText(applied: EaApplied): string {
  switch (applied.state) {
    case 'restarting':
      return applied.detail === null
        ? 'The EA restarts with it now.'
        : `The EA restarts with it now, but its host file reports: ${applied.detail}`
    case 'unchanged':
      return 'The EA already runs on it.'
    case 'not_running':
      return 'The EA is not running; it takes this when it starts.'
    case 'refused':
      return `The EA did not take it: ${applied.detail ?? 'no reason given'}`
  }
}
