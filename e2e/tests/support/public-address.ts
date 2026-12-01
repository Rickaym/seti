import type { APIRequestContext } from '@playwright/test'
import type { ChannelSecret, Envelope } from '@seti/shared'
import { expect } from './fixtures.js'

export const SHARE_ADDRESS = 'https://share.example.com'
export const HOOKS_ADDRESS = 'https://hooks.example.com'

/** Serves share links and webhooks on Seti's own host again. */
export async function clearPublicAddresses(request: APIRequestContext): Promise<void> {
  for (const surface of ['share', 'hooks']) {
    expect((await request.put(`/api/public-addresses/${surface}`, { data: { url: null } })).ok()).toBe(true)
  }
}

export async function newWebhook(request: APIRequestContext, name: string): Promise<ChannelSecret> {
  const response = await request.post('/api/channels', { data: { name, preset: 'generic', subscribe_ea: false } })
  expect(response.ok()).toBe(true)
  return ((await response.json()) as Envelope<ChannelSecret>).data
}
