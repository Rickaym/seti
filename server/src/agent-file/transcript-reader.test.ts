import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { openTranscript, transcriptLines, type OpenTranscript, type ReadPlan } from './transcript-reader.js'

const scratch = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const nodePath = await import('node:path')
  const root = mkdtempSync(nodePath.join(tmpdir(), 'seti-transcript-reader-test-'))
  process.env.SETI_HOME = nodePath.join(root, 'seti')
  process.env.SETI_CLAUDE_HOME = nodePath.join(root, 'claude')
  return root
})

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true })
})

const MB = 1024 * 1024
const READ_MAX = 64 * MB
const plan = (extra: Partial<ReadPlan> = {}): ReadPlan => ({
  lineBytes: MB,
  deadline: Date.now() + 60_000,
  ...extra,
})

let files = 0
function transcript(body: string | Buffer): string {
  files += 1
  const file = path.join(scratch, `t-${String(files)}.jsonl`)
  fs.writeFileSync(file, body)
  return file
}

async function linesOf(opened: OpenTranscript, read: ReadPlan = plan()): Promise<(string | null)[]> {
  const out: (string | null)[] = []
  try {
    for await (const line of transcriptLines(opened, read)) {
      out.push(line)
    }
  } finally {
    fs.closeSync(opened.fd)
  }
  return out
}

const failure = async (run: () => unknown) =>
  Promise.resolve()
    .then(run)
    .then(
      () => null,
      (e: unknown) => (e as { status?: number }).status ?? String(e),
    )

describe('reading a transcript an agent can write', () => {
  it('splits lines on bytes, keeping text across chunk edges', async () => {
    const long = '\u00e9'.repeat(700_000)
    expect(
      await linesOf(openTranscript(transcript(`a\n${long}\nlast`), READ_MAX), plan({ lineBytes: 4 * MB })),
    ).toEqual(['a', long, 'last'])
    expect(await linesOf(openTranscript(transcript(''), READ_MAX))).toEqual([])
  })

  it('passes a line over the cap as null, never joining it, and goes on', async () => {
    const file = transcript(Buffer.concat([Buffer.from('one\n'), Buffer.alloc(24 * MB, 0x61), Buffer.from('\ntwo\n')]))
    const concat = vi.spyOn(Buffer, 'concat')
    const lines = await linesOf(openTranscript(file, READ_MAX))
    const joined = concat.mock.calls.map(([parts, total]) => total ?? parts.reduce((sum, part) => sum + part.length, 0))
    concat.mockRestore()
    expect(lines).toEqual(['one', null, 'two'])
    expect(Math.max(...joined)).toBeLessThanOrEqual(MB)
  })

  it('reads only what was there when it opened, and can read it twice', async () => {
    const file = transcript('one\ntwo\n')
    const opened = openTranscript(file, READ_MAX)
    fs.appendFileSync(file, 'three\n')
    const first: (string | null)[] = []
    for await (const line of transcriptLines(opened, plan())) {
      first.push(line)
    }
    expect(first).toEqual(['one', 'two'])
    expect(await linesOf(opened)).toEqual(['one', 'two'])
  })

  it('gives up past its deadline or when the request is cancelled', async () => {
    const opened = () => openTranscript(transcript('one\ntwo\n'), READ_MAX)
    expect(await failure(async () => linesOf(opened(), plan({ deadline: Date.now() - 1 })))).toBe(503)
    expect(await failure(async () => linesOf(opened(), plan({ signal: AbortSignal.abort() })))).toBe(503)
  })

  it('refuses a transcript over the scan ceiling, a link and a FIFO without reading them', async () => {
    expect(await failure(() => openTranscript(transcript('x'.repeat(2048)), 1024))).toBe(413)
    const link = path.join(scratch, 'link.jsonl')
    fs.symlinkSync(transcript('a\n'), link)
    expect(await failure(() => openTranscript(link, READ_MAX))).toBe(409)
    const fifo = path.join(scratch, 'fifo.jsonl')
    execFileSync('/usr/bin/mkfifo', [fifo])
    expect(await failure(() => openTranscript(fifo, READ_MAX))).toBe(409)
  })
})
