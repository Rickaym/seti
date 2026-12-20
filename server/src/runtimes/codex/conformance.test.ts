import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { closed, turnEnd, ofType } from '../conformance/case.js'
import { CASES, describeAdapter } from '../conformance/describe.js'
import { stopAll, type RealProcess } from '../conformance/real-process.js'
import { subjectOf } from '../conformance/subject.js'
import { ScriptedResponses, type CallMapper } from './conformance-responses.js'
import { codeModeCall, codexCall } from './conformance-rig.js'
import { CODEX_GAPS, codexTarget, type CodexBench } from './conformance-target.js'

/** A model the suite runs Codex with, and how that model calls its tools. */
interface Shape {
  model: string
  calls: CallMapper
}

/** One model that Codex offers its tools to directly, and one that calls them from a script. */
const SHAPES: Shape[] = [
  { model: 'gpt-5.5', calls: codexCall },
  { model: 'gpt-6.2-sol', calls: codeModeCall },
]

/** The scripted model and a folder for the rigs, for the binary named, if any. */
async function benchFor(binary: string, shape: Shape): Promise<CodexBench | null> {
  if (binary === '') {
    return null
  }
  const model = new ScriptedResponses(shape.calls)
  const baseUrl = await model.start()
  const folder = mkdtempSync(path.join(tmpdir(), 'seti-codex-rigs-'))
  const started: RealProcess[] = []
  afterAll(async () => {
    await stopAll(started)
    model.close()
    rmSync(folder, { recursive: true, force: true })
  })
  return { binary, model, baseUrl, folder, started, agentModel: shape.model }
}

const binary = process.env.SETI_CODEX_BIN ?? ''

describe.runIf(process.env.CI === 'true')('the Codex conformance run in CI', () => {
  it('has the pinned binary, so the cases below run instead of skipping', () => {
    expect(binary, 'CI must set SETI_CODEX_BIN (scripts/codex-binary.mjs)').not.toBe('')
  })
})

for (const shape of SHAPES) {
  const bench = await benchFor(binary, shape)
  describe.skipIf(bench === null)(`Codex with ${shape.model} over the binary SETI_CODEX_BIN names`, () => {
    if (bench !== null) {
      describeAdapter(codexTarget(bench))

      it('gates a native child command and keeps the parent running after denial', async () => {
        const subject = subjectOf(codexTarget(bench))
        const steps = [{ call: { tool: 'sh', args: { cmd: 'make' } } }, { say: 'child done' }]
        const rig = subject.rig({ turns: [[{ subagent: { label: 'research', steps } }, { say: 'parent done' }]] })
        const asks: string[] = []
        const run = await subject.open(rig, {
          host: {
            decide: async (call) => {
              asks.push(call.kind)
              return Promise.resolve({ allow: false, message: 'Denied' })
            },
            ask: async () => Promise.resolve({}),
          },
        })
        run.send('go')
        expect((await turnEnd(run, 1)).result).toBe('parent done')
        expect(asks).toEqual(['shell'])
        expect(rig.effects).toEqual([])
        expect(ofType(run, 'turn.ended')).toHaveLength(1)
        expect(ofType(run, 'job.ended')[0]?.summary).toBe('child done')
        await closed(run)
      })
      it('keeps account routing and MCP permissions in delegated work', async () => {
        const subject = subjectOf(codexTarget(bench))
        const calls = [
          { call: { tool: 'my-server.read', args: { n: 1 }, output: 'ok' } },
          { call: { tool: 'my-server.write', args: { n: 2 }, output: 'blocked' } },
          { say: 'worker done' },
        ]
        // The direct-tools model does not offer collaboration to children in this Codex version.
        const nested = shape.calls === codeModeCall
        const steps = nested ? [{ subagent: { label: 'worker', steps: calls } }, { say: 'research done' }] : calls
        const rig = subject.rig({
          turns: [[{ subagent: { label: 'research', steps } }, { say: 'parent done' }]],
          launcher: {
            env: {
              PATH: '/usr/bin:/bin',
              HOME: '/sandbox/home',
              SETI_MODEL_KEY: 'placeholder',
              SETI_CODEX_ACCOUNT_URL: bench.baseUrl,
            },
          },
        })
        const asks: string[] = []
        const run = await subject.open(rig, {
          host: {
            decide: async (call) => {
              asks.push(call.name)
              return Promise.resolve(call.mcp?.tool === 'read' ? { allow: true } : { allow: false, message: 'Denied' })
            },
            ask: async () => Promise.resolve({}),
          },
        })
        run.send('go')
        expect((await turnEnd(run, 1)).result).toBe('parent done')
        expect(asks).toEqual(['mcp__my-server__read', 'mcp__my-server__write'])
        expect(rig.effects).toEqual(['my-server.read {"n":1}'])
        const jobs = ofType(run, 'job.started')
        expect(jobs.map((job) => job.label)).toEqual(nested ? ['research', 'worker'] : ['research'])
        if (nested) {
          expect(jobs[1]).toMatchObject({ thread: jobs[0]?.jobId, bySubagent: true })
        }
        expect(ofType(run, 'job.ended')).toHaveLength(jobs.length)
        await closed(run)
      })
      it('stops a native child without interrupting the parent', async () => {
        const subject = subjectOf(codexTarget(bench))
        const rig = subject.rig({
          turns: [
            [{ subagent: { label: 'research', background: true, steps: [{ hold: true }] } }, { say: 'parent done' }],
          ],
        })
        const run = await subject.open(rig)
        run.send('go')
        const job = await run.until((e) => e.type === 'job.started', 'child start')
        if (job.type !== 'job.started') {
          throw new Error('missing child')
        }
        await run.stopBackground(job.jobId)
        expect(await run.until((e) => e.type === 'job.ended', 'child end')).toMatchObject({ status: 'stopped' })
        expect((await turnEnd(run, 1)).result).toBe('parent done')
        await closed(run)
      })
      it('keeps two live children separate across parent completion', async () => {
        const subject = subjectOf(codexTarget(bench))
        const spawnChild = (label: string) => ({
          subagent: { label, background: true, steps: [{ hold: true as const }] },
        })
        const rig = subject.rig({ turns: [[spawnChild('first'), spawnChild('second'), { say: 'parent done' }]] })
        const run = await subject.open(rig)
        run.send('go')
        expect((await turnEnd(run, 1)).result).toBe('parent done')
        await run.until(() => ofType(run, 'job.started').length === 2, 'two child jobs')
        const jobs = ofType(run, 'job.started')
        expect(new Set(jobs.map((job) => job.jobId)).size).toBe(2)
        expect(jobs.map((job) => job.label).sort((a, b) => a.localeCompare(b))).toEqual(['first', 'second'])
        for (const job of jobs) {
          await run.stopBackground(job.jobId)
          expect(await run.until((e) => e.type === 'job.ended' && e.jobId === job.jobId, 'child stop')).toMatchObject({
            status: 'stopped',
          })
        }
        expect(ofType(run, 'turn.ended')).toHaveLength(1)
        await closed(run)
      })
    }
  })
}

it('every known gap of the Codex adapter names a case of the suite', () => {
  const ids = new Set(CASES.map((each) => each.id))
  expect(Object.keys(CODEX_GAPS).filter((id) => !ids.has(id))).toEqual([])
})
