import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { modelProof, type ProofRow } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { ProofFailure } from './api.js'
import { Budget, cleanReason, mergeRows, outcomeOf, readRows, writeRows } from './results.js'

class Skip extends Error {}
class NotHere extends Error {}

const row = (feature: ProofRow['feature'], outcome: ProofRow['outcome'], model = 'fake-1'): ProofRow => ({
  runtime: 'codex',
  model,
  feature,
  outcome,
  reason: outcome === 'fail' ? 'the reply did not hold X' : '',
  date: '2026-11-29',
  version: '0.0.0',
})

describe('proof results', () => {
  it('turns what a feature threw into its outcome and reason', () => {
    const kindOf = (e: unknown) => {
      if (e instanceof Skip) {
        return 'skip'
      }
      return e instanceof NotHere ? 'na' : null
    }
    expect(outcomeOf(null, kindOf)).toEqual({ outcome: 'pass', reason: '' })
    expect(outcomeOf(new Skip('no key'), kindOf)).toEqual({ outcome: 'skip', reason: 'no key' })
    expect(outcomeOf(new NotHere('one runtime'), kindOf)).toEqual({ outcome: 'na', reason: 'one runtime' })
    expect(outcomeOf(new ProofFailure('timed out'), kindOf)).toEqual({ outcome: 'fail', reason: 'timed out' })
    expect(outcomeOf(new TypeError('x is undefined'), kindOf).reason).toBe('runner error: x is undefined')
  })

  it('keeps reasons to one short line and masks anything shaped like a key', () => {
    const reason = cleanReason(`401 from sk-${'a'.repeat(30)}\nand\tmore ${'y'.repeat(400)}`)
    expect(reason).not.toContain('sk-a')
    expect(reason).toContain('[key]')
    expect(reason).not.toMatch(/[\n\t]/)
    expect(reason.length).toBeLessThanOrEqual(300)
    expect(cleanReason('I can\u2019t run \u201csleep\u201d \u2014 ok')).toBe('I can\'t run "sleep" ? ok')
  })

  it('never lets a skip hide a pass on the same version', () => {
    const pass = row('chat', 'pass')
    expect(mergeRows([pass], [{ ...row('chat', 'skip'), reason: 'budget' }])).toEqual([pass])
    const newer = { ...row('chat', 'skip'), version: '0.0.1' }
    expect(mergeRows([pass], [newer])).toEqual([newer])
    expect(mergeRows([pass], [row('chat', 'fail')])[0]?.outcome).toBe('fail')
  })

  it('replaces the rows a run wrote again and keeps the rest in a stable order', () => {
    const merged = mergeRows([row('edit', 'fail'), row('chat', 'pass', 'fake-2')], [row('edit', 'pass')])
    expect(merged.map((each) => `${each.model}/${each.feature}/${each.outcome}`)).toEqual([
      'fake-1/edit/pass',
      'fake-2/chat/pass',
    ])
  })

  it('writes the file the mark reads, which a model clears only by passing every feature', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'proof-')), 'proof.json')
    writeRows(file, [row('chat', 'pass'), row('deny', 'fail')])
    const rows = readRows(file)
    expect(modelProof('codex', 'fake-1', rows)).toEqual({ proven: false, failed: ['deny'] })
    const all = (['chat', 'edit', 'allow', 'deny', 'no_ask', 'question', 'seti_tool', 'connection'] as const).map(
      (feature) => row(feature, 'pass'),
    )
    const rest = (['stop_resume', 'update', 'restart', 'usage'] as const).map((feature) => row(feature, 'pass'))
    writeRows(file, [...all, ...rest, row('continue_on', 'skip')])
    expect(modelProof('codex', 'fake-1', readRows(file)).proven).toBe(false)
    writeRows(file, [row('continue_on', 'na')])
    expect(modelProof('codex', 'fake-1', readRows(file))).toEqual({ proven: true, failed: [] })
    expect(modelProof('codex', 'never-run', readRows(file)).proven).toBe(false)
  })

  it('stops once the reported cost reaches the budget, or at once on a usage limit', () => {
    const budget = new Budget(1)
    budget.add(0.4)
    expect(budget.stopped).toBeNull()
    budget.add(0.6)
    expect(budget.stopped).toContain('budget of 1 USD')
    const limited = new Budget(5)
    limited.halt('usage limit')
    expect(limited.stopped).toBe('usage limit')
  })
})
