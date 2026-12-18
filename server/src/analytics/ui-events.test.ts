import {
  attachmentCount,
  queryBand,
  resultBand,
  textBand,
  type AnalyticsState,
  type BrowserEventsResult,
} from '@seti/shared'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../app.js'
import { userApi } from '../test-api.js'

const api = userApi(createApp())

const report = async (events: unknown[]) => api.send<BrowserEventsResult>('POST', '/analytics/events', { events })

const event = (name: string, props: Record<string, unknown>) => ({ event: name, props, ms_ago: 0 })

beforeAll(async () => {
  await api.sendOk('PUT', '/analytics', { recording: true })
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + 60_000)
})

describe("the client's palette, search, file and reply box events", () => {
  it('keeps each by kind and band alone', async () => {
    const events = [
      event('palette_used', { mode: 'places', target: 'settings', query: '3-5', results: '1-5' }),
      event('search_used', { scope: 'files', mode: 'text', query: '6-15', results: '51+' }),
      event('file_opened', { kind: 'markdown', editable: true }),
      event('composer_sent', {
        kind: 'message',
        length: 'medium',
        attachments: 2,
        interrupt: false,
        while_running: true,
      }),
    ]
    expect((await report(events)).data).toMatchObject({ recorded: 4, dropped: 0 })
    const kept = (await api.sendOk<AnalyticsState>('GET', '/analytics')).recent.map((record) => record.event)
    expect(kept).toEqual(expect.arrayContaining(['palette_used', 'search_used', 'file_opened', 'composer_sent']))
  })

  it('drops a query, a file name, a path or a command in place of a band', async () => {
    const events = [
      event('palette_used', { mode: 'places', target: 'settings', query: 'sharing', results: '1-5' }),
      event('search_used', { scope: 'files', mode: 'name', query: '3-5', results: '1-5', text: 'secret' }),
      event('file_opened', { kind: 'notes.md', editable: true }),
      event('composer_sent', {
        kind: 'git push',
        length: 'short',
        attachments: 0,
        interrupt: false,
        while_running: false,
      }),
    ]
    expect((await report(events)).data).toMatchObject({ recorded: 0, dropped: 4 })
  })

  it('keeps a send with more than 50 attachments, counted at 50', async () => {
    const send = (attachments: number) =>
      event('composer_sent', { kind: 'message', length: 'short', attachments, interrupt: false, while_running: false })
    expect((await report([send(attachmentCount(73))])).data).toMatchObject({ recorded: 1, dropped: 0 })
    expect([0, 3, 50, 51, 73].map(attachmentCount)).toEqual([0, 3, 50, 50, 50])
  })

  it('bands lengths and counts at their edges', () => {
    expect([0, 1, 2, 3, 5, 6, 15, 16].map(queryBand)).toEqual([
      'empty',
      '1-2',
      '1-2',
      '3-5',
      '3-5',
      '6-15',
      '6-15',
      '16+',
    ])
    expect([0, 1, 5, 6, 50, 51].map(resultBand)).toEqual(['0', '1-5', '1-5', '6-50', '6-50', '51+'])
    expect([0, 80, 81, 400, 401, 2000, 2001].map(textBand)).toEqual([
      'empty',
      'short',
      'medium',
      'medium',
      'long',
      'long',
      'very_long',
    ])
  })
})
