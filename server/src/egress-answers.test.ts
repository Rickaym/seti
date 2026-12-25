import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { answerLate, ControlLate } from './egress-answers.js'

async function statusOf(run: () => Promise<void>): Promise<{ status: number; text: string }> {
  const server = http.createServer((_req, res) => {
    void answerLate(res, run)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const res = await fetch(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}/`)
    return { status: res.status, text: await res.text() }
  } finally {
    server.close()
  }
}

describe('answerLate', () => {
  it('answers a late control plane with a 503 and any other failure with a 502, never a throw', async () => {
    expect((await statusOf(async () => Promise.reject(new ControlLate()))).status).toBe(503)
    const failed = await statusOf(async () => Promise.reject(new RangeError('Maximum call stack size exceeded')))
    expect(failed).toEqual({ status: 502, text: 'Seti sandbox proxy could not handle this request.' })
  })
})
