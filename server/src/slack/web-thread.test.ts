import { expect, it, vi } from 'vitest'
import { readSlackThread } from './web-thread.js'

const channel = 'C1234567890'
const ts = '1700000000.000100'
const token = ['xoxp', 'test', 'only'].join('-')

it('requests a bounded read of the exact parent and keeps files, headers and credentials out', async () => {
  const messages = Array.from({ length: 18 }, (_, index) => ({
    channel,
    ts: `1700000000.${String(index + 100).padStart(6, '0')}`,
    thread_ts: ts,
    user: 'U1234567890',
    text: token + 'x'.repeat(1500),
    files: [{ url_private: 'sensitive' }],
  }))
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, messages }))
  const result = await readSlackThread(channel, ts, token, fetcher)
  expect(fetcher).toHaveBeenCalledWith(
    'https://slack.com/api/conversations.replies?channel=C1234567890&ts=1700000000.000100&limit=15',
    expect.objectContaining({
      method: 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
      redirect: 'error',
    }),
  )
  expect(result.messages).toHaveLength(15)
  expect(result.messages[0]?.text).toHaveLength(640)
  expect(result.more).toBe(true)
  expect(JSON.stringify(result)).not.toContain(token)
  expect(JSON.stringify(result)).not.toContain('sensitive')
})

it('rejects injected arguments without making a network request', async () => {
  const fetcher = vi.fn<typeof fetch>()
  await expect(readSlackThread(`${channel}&limit=100`, ts, token, fetcher)).rejects.toMatchObject({ status: 400 })
  await expect(readSlackThread(channel, `${ts}&foo`, token, fetcher)).rejects.toMatchObject({ status: 400 })
  expect(fetcher).not.toHaveBeenCalled()
})

it('fails closed on other threads, overlong responses and errors', async () => {
  const read = async (value: unknown) =>
    readSlackThread(channel, ts, token, async () => Promise.resolve(Response.json(value)))
  await expect(read({ ok: true, messages: [{ ts, channel: 'C0000000000' }] })).rejects.toMatchObject({ status: 502 })
  await expect(read({ ok: true, messages: [{ ts }, { ts: '1700000001.000000' }] })).rejects.toMatchObject({
    status: 502,
  })
  await expect(read({ ok: true, messages: [{ ts, text: 'x'.repeat(524288) }] })).rejects.toMatchObject({ status: 502 })
  await expect(read({ ok: false, error: 'missing_scope' })).rejects.toMatchObject({ status: 403 })
  await expect(read({ ok: false, error: token })).rejects.not.toThrow(token)
  const failed = vi.fn<typeof fetch>().mockRejectedValue(new Error(token))
  await expect(readSlackThread(channel, ts, token, failed)).rejects.not.toThrow(token)
  const limited = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429 }))
  await expect(readSlackThread(channel, ts, token, limited)).rejects.toMatchObject({ status: 429 })
  expect(limited).toHaveBeenCalledTimes(1)
})
