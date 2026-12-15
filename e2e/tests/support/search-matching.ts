import type { Page } from '@playwright/test'
import type { ConversationSearchResult, MeaningOff, RelatedMode } from '@seti/shared'

/** Answers the palette's related lookups as if search matched in `mode`, keeping the real hits. */
export async function matchAs(page: Page, mode: RelatedMode, off: MeaningOff | null): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/search' && url.searchParams.get('related') === 'true',
    async (route) => {
      const real = (await (await route.fetch()).json()) as { data: ConversationSearchResult }
      await route.fulfill({ json: { ...real, data: { ...real.data, related_mode: mode, related_off: off } } })
    },
  )
}

/** The palette's line saying how it matched. */
export const matchLine = (page: Page) => page.getByTestId('match-line')
