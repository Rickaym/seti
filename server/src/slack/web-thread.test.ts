import { expect, it, vi } from 'vitest'
import { downloadSlackFile, readSlackHistory, readSlackThread } from './web-thread.js'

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
  const result = await readSlackThread({ channel, ts }, token, fetcher)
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
  await expect(readSlackThread({ channel: `${channel}&limit=100`, ts }, token, fetcher)).rejects.toMatchObject({
    status: 400,
  })
  await expect(readSlackThread({ channel, ts: `${ts}&foo` }, token, fetcher)).rejects.toMatchObject({ status: 400 })
  expect(fetcher).not.toHaveBeenCalled()
})

it('fails closed on other threads, overlong responses and errors', async () => {
  const read = async (value: unknown) =>
    readSlackThread({ channel, ts }, token, async () => Promise.resolve(Response.json(value)))
  await expect(read({ ok: true, messages: [{ ts, channel: 'C0000000000' }] })).rejects.toMatchObject({ status: 502 })
  await expect(read({ ok: true, messages: [{ ts }, { ts: '1700000001.000000' }] })).rejects.toMatchObject({
    status: 502,
  })
  await expect(read({ ok: true, messages: [{ ts, text: 'x'.repeat(524288) }] })).rejects.toMatchObject({ status: 502 })
  await expect(read({ ok: false, error: 'missing_scope' })).rejects.toMatchObject({ status: 403 })
  await expect(read({ ok: false, error: token })).rejects.not.toThrow(token)
  const failed = vi.fn<typeof fetch>().mockRejectedValue(new Error(token))
  await expect(readSlackThread({ channel, ts }, token, failed)).rejects.not.toThrow(token)
  const limited = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 429 }))
  await expect(readSlackThread({ channel, ts }, token, limited)).rejects.toMatchObject({ status: 429 })
  expect(limited).toHaveBeenCalledTimes(1)
})

const file = {
  id: 'F0123456789',
  mode: 'hosted',
  is_external: false,
  size: 4,
  name: '../../note.txt',
  url_private_download: 'https://files.slack.com/files-pri/T0123456789-F0123456789/download/note.txt',
}
const replies = (files: unknown[]) =>
  Response.json({
    ok: true,
    messages: [{ ts }, { ts: '1700000000.000200', thread_ts: ts, files }],
  })

it('only lists safe references on opt-in and downloads the exact attachment after a fresh read', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(replies([file]))
    .mockResolvedValueOnce(replies([file]))
    .mockResolvedValueOnce(replies([file]))
    .mockResolvedValueOnce(new Response('data'))
  const plain = await readSlackThread({ channel, ts }, token, fetcher)
  expect(plain.messages[1]).not.toHaveProperty('files')
  const listed = await readSlackThread({ channel, ts }, token, fetcher, true)
  expect(listed.messages[1]?.files).toEqual([{ id: file.id, name: 'note.txt', size: 4 }])
  expect(JSON.stringify(listed)).not.toContain('files.slack.com')
  const check = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const saved = await downloadSlackFile({ channel, ts, id: file.id }, token, check, fetcher)
  expect(saved).toEqual({ name: 'note.txt', bytes: Buffer.from('data') })
  expect(check).toHaveBeenCalledTimes(2)
  expect(fetcher).toHaveBeenNthCalledWith(
    4,
    file.url_private_download,
    expect.objectContaining({ method: 'GET', redirect: 'error', headers: { authorization: `Bearer ${token}` } }),
  )
})

it('never sends a second request for files outside the thread, oversize files or unsafe URLs', async () => {
  const bad = [
    { ...file, id: 'F9999999999' },
    { ...file, is_external: true },
    { ...file, mode: 'external' },
    { ...file, size: 25 * 1024 * 1024 + 1 },
    ...[
      'https://example.com/note',
      'https://files.slack.com@evil.example/a',
      'https://files.slack.com.evil.example/a',
      file.url_private_download.replace('F0123456789', 'F1111111111'),
      file.url_private_download.replace('note.txt', '%2e%2e'),
      `${file.url_private_download}?fake`,
      `${file.url_private_download}%2fother`,
    ].map((url) => ({ ...file, url_private_download: url })),
  ]
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(replies(bad))
    .mockResolvedValueOnce(replies([file]))
  const check = vi.fn<() => Promise<void>>()
  await expect(downloadSlackFile({ channel, ts, id: file.id }, token, check, fetcher)).rejects.toMatchObject({
    status: 404,
  })
  await expect(downloadSlackFile({ channel, ts, id: 'F9999999999' }, token, check, fetcher)).rejects.toMatchObject({
    status: 404,
  })
  expect(check).not.toHaveBeenCalled()
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('refuses redirects, incomplete or oversized bodies and revoked access', async () => {
  const check = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  for (const response of [
    new Response(null, { status: 302, headers: { location: 'https://example.com' } }),
    new Response('foo'),
    new Response('extra'),
  ]) {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(replies([file]))
      .mockResolvedValueOnce(response)
    await expect(downloadSlackFile({ channel, ts, id: file.id }, token, check, fetcher)).rejects.toMatchObject({
      status: 502,
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  }
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(replies([file]))
  check.mockRejectedValueOnce(new Error('revoked'))
  await expect(downloadSlackFile({ channel, ts, id: file.id }, token, check, fetcher)).rejects.toThrow('revoked')
  expect(fetcher).toHaveBeenCalledTimes(1)
})

it('pages history by timestamp with no redirects, private links or credentials in results', async () => {
  const before = '1700000000.000300'
  const broadcast = '1700000000.000200'
  const messages = [
    { channel, ts: broadcast, thread_ts: ts, text: token, files: [file] },
    { channel, ts, reply_count: 7, text: 'Root' },
  ]
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ok: true, messages, has_more: true }))
  const result = await readSlackHistory({ channel, before }, token, fetcher)
  expect(fetcher).toHaveBeenCalledWith(
    'https://slack.com/api/conversations.history?channel=C1234567890&limit=15&latest=1700000000.000300&inclusive=false',
    expect.objectContaining({
      redirect: 'error',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    }),
  )
  expect(result).toMatchObject({
    channel,
    before: ts,
    messages: [
      { ts: broadcast, parent: ts, text: '[redacted]' },
      { ts, parent: ts, replies: 7 },
    ],
  })
  expect(JSON.stringify(result)).not.toContain('files.slack.com')
})

it('rejects invalid pagination, mismatched channels and repeated message IDs', async () => {
  const fetcher = vi.fn<typeof fetch>()
  await expect(readSlackHistory({ channel, before: `${ts}&limit=99` }, token, fetcher)).rejects.toMatchObject({
    status: 400,
  })
  expect(fetcher).not.toHaveBeenCalled()
  for (const messages of [[{ channel: 'C9876543210', ts }], [{ ts }, { ts }], [{ ts, thread_ts: 'bad' }]]) {
    fetcher.mockResolvedValueOnce(Response.json({ ok: true, messages }))
    await expect(readSlackHistory({ channel }, token, fetcher)).rejects.toMatchObject({ status: 502 })
  }
  fetcher.mockResolvedValueOnce(Response.json({ ok: true, messages: [] }))
  await expect(readSlackHistory({ channel }, token, fetcher)).resolves.toEqual({ channel, messages: [], before: null })
})
