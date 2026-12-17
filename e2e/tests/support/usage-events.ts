import type { APIRequestContext, Page } from '@playwright/test'
import type { AnalyticsRecord, AnalyticsState } from '@seti/shared'

/** Hides the page, as switching apps does, so the client sends what it holds at once. */
export async function hidePage(page: Page): Promise<void> {
  const sent = page.waitForResponse((res) => res.url().endsWith('/api/analytics/events'))
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await sent
}

/** The newest recorded events, as Settings, Analytics shows them. */
export async function recordedEvents(request: APIRequestContext): Promise<AnalyticsRecord[]> {
  const res = await request.get('/api/analytics')
  return ((await res.json()) as { data: AnalyticsState }).data.recent
}
