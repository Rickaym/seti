import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { AGENT_FILE_LIMITS } from '@seti/shared'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { openTranscript, TRANSCRIPT_READ_MAX, transcriptLines } from './transcript-reader.js'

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

let files = 0
function transcript(body: string | Buffer): string {
  files += 1
  const file = path.join(scratch, `t-${String(files)}.jsonl`)
  fs.writeFileSync(file, body)
  return file
}

async function linesOf(file: string): Promise<string[]> {
  const out: string[] = []
  for await (const line of transcriptLines(openTranscript(file))) {
    out.push(line)
  }
  return out
}

const failure = async (run: Promise<unknown>) =>
  run.then(
    () => null,
    (e: unknown) => (e as { status?: number }).status ?? String(e),
  )

describe('reading a transcript an agent can write', () => {
  it('splits lines on bytes, keeping text across chunk edges', async () => {
    const long = '\u00e9'.repeat(70_000)
    expect(await linesOf(transcript(`a\n${long}\nlast`))).toEqual(['a', long, 'last'])
    expect(await linesOf(transcript(''))).toEqual([])
  })

  it('refuses one line past the cap before it becomes a string, kept or not', async () => {
    const line = Buffer.alloc(AGENT_FILE_LIMITS.lineBytes + 1, 0x61)
    expect(await failure(linesOf(transcript(line)))).toBe(413)
    expect(await failure(linesOf(transcript(Buffer.concat([Buffer.from('{"type":"x"}\n'), line]))))).toBe(413)
  })

  it('reads only what was there when it opened, though the agent keeps writing', async () => {
    const file = transcript('one\ntwo\n')
    const opened = openTranscript(file)
    fs.appendFileSync(file, `${'x'.repeat(AGENT_FILE_LIMITS.lineBytes * 2)}\nthree\n`)
    const lines: string[] = []
    for await (const line of transcriptLines(opened)) {
      lines.push(line)
    }
    expect(lines).toEqual(['one', 'two'])
  })

  it('refuses a transcript over the read cap, a link and a FIFO without reading them', async () => {
    const big = transcript('')
    fs.truncateSync(big, TRANSCRIPT_READ_MAX + 1)
    expect(await failure(Promise.resolve().then(() => openTranscript(big)))).toBe(413)
    const link = path.join(scratch, 'link.jsonl')
    fs.symlinkSync(transcript('a\n'), link)
    expect(await failure(Promise.resolve().then(() => openTranscript(link)))).toBe(409)
    const fifo = path.join(scratch, 'fifo.jsonl')
    execFileSync('/usr/bin/mkfifo', [fifo])
    expect(await failure(Promise.resolve().then(() => openTranscript(fifo)))).toBe(409)
  })
})
