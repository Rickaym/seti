import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'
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

/** An OpenAI-compatible embeddings endpoint on this machine that takes no key, for one test. */
export async function fakeEmbeddings(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { input?: string[]; dimensions?: number }
      const length = body.dimensions ?? 384
      const data = (body.input ?? []).map((_, index) => ({ index, embedding: new Array<number>(length).fill(0.1) }))
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${String(port)}/v1`,
    close: async () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve()
        })
      }),
  }
}

/** Saves `url` as the embeddings endpoint in the Search card, with the model's own length. */
export async function saveEndpoint(card: Locator, url: string): Promise<void> {
  await card.getByRole('textbox', { name: 'Base URL' }).fill(url)
  await card.getByRole('textbox', { name: 'Model' }).fill('local-embed')
  await card.getByRole('textbox', { name: 'Dimensions' }).fill('')
  await card.getByRole('button', { name: 'Save' }).click()
}
