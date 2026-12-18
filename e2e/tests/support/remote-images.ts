import type { Page } from '@playwright/test'
import { unique } from './fixtures.js'
import { seedReply } from './link-pills.js'
import { SINK_IMAGE, type SinkUpstream } from './sink-upstream.js'

export const IMAGE_HOST = new URL(SINK_IMAGE).hostname

/** An idle agent whose reply shows the sink's picture by an address that carries a word out. */
export async function seedRemoteImage(title: string): Promise<{ id: string; path: string }> {
  const word = unique('secret')
  const url = `${SINK_IMAGE}?d=${word}`
  const id = await seedReply(unique(title), `Here is the chart:\n\n![Latency chart](${url})\n\nIt dips at noon.`)
  return { id, path: `${new URL(url).pathname}?d=${word}` }
}

/** Every address the browser asks for from now on, service worker included. */
export function browserRequests(page: Page): string[] {
  const asked: string[] = []
  page.context().on('request', (request) => {
    asked.push(request.url())
  })
  return asked
}

/** The addresses on the picture's host that the browser asked for. */
export const toHost = (asked: readonly string[]) => asked.filter((url) => new URL(url).hostname === IMAGE_HOST)

/** The fetches of the picture at `path` that reached the fake upstream, from Seti's server. */
export const pictureFetches = (sink: SinkUpstream, path: string) =>
  sink.seen.filter((seen) => seen.method === 'GET' && seen.path === path)
