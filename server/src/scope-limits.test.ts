import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { defaultMemoryCap } from '@seti/shared'
import { expect, it, vi } from 'vitest'
import * as scopes from './memory-scope.js'
import { applyCaps, applyCpuCaps } from './scope-limits.js'
import { scopeShares } from './scope-shares.js'
import { setAgentSlice } from './scope-slices.js'

it('changes shared Docker limits once alongside every running scope', async () => {
  const runtimeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scope-limits-'))
  const systemctl = path.join(runtimeDir, 'systemctl')
  const host = { runtimeDir, systemctl, systemdRun: '', cpu: true, bindTo: null }
  const cap = defaultMemoryCap(8192)
  const cpu = { quota_percent: 100 }
  const plan: scopes.ScopePlan = { taskId: 'docker', kind: 'shell', host, cap, cpu }
  const live = ['a.scope', 'b.scope'].map((unit) => ({ unit, dir: null, plan, cap, cpu }))
  const mock = vi.spyOn(scopes, 'liveScopes').mockReturnValue(live)
  setAgentSlice('docker', 'agent.slice')
  try {
    fs.writeFileSync(systemctl, '#!/bin/sh\necho "$*" >> "$XDG_RUNTIME_DIR/log"\n', { mode: 0o700 })
    const next = defaultMemoryCap(32768)
    await applyCaps(async () => Promise.resolve(next))
    await applyCpuCaps(async () => Promise.resolve({ quota_percent: 50 }))
    await applyCaps(async () => Promise.resolve(next))
    const log = fs.readFileSync(path.join(runtimeDir, 'log'), 'utf8').trim().split('\n')
    expect(log).toHaveLength(6)
    for (const unit of ['agent.slice', 'a.scope', 'b.scope']) {
      expect(log.some((line) => line.includes(unit) && line.includes('CPUQuota=50%'))).toBe(true)
      expect(log.some((line) => line.includes(unit) && line.includes(`MemoryMax=${String(next.max_mb)}M`))).toBe(true)
    }
  } finally {
    mock.mockRestore()
    setAgentSlice('docker', null)
    fs.rmSync(runtimeDir, { recursive: true, force: true })
  }
})

it('redistributes soft shares as scopes enter and leave without multiplying Docker budgets', () => {
  const cap = defaultMemoryCap(8192)
  const cpu = { quota_percent: 100 }
  const host = { runtimeDir: '', systemctl: '', systemdRun: '', cpu: true, bindTo: null }
  const plan: scopes.ScopePlan = { taskId: 'docker', kind: 'shell', host, cap, cpu }
  const a = { unit: 'a', dir: '/a', plan, cap, cpu, slice: 'docker.slice' }
  const b = { ...a, unit: 'b' }
  const c = { unit: 'c', dir: '/c', plan: { ...plan, taskId: 'other' }, cap, cpu }
  const shares = scopeShares([a, b, c], 8192)
  expect(shares.get('docker.slice')).toMatchObject({ weight: 50, low: 2048 })
  expect(shares.get('a')).toMatchObject({ weight: 25, low: 1024 })
  expect(shares.get('c')).toMatchObject({ weight: 50, low: 2048 })
  expect(scopeShares([a], 8192).get('a')).toMatchObject({ weight: 50, low: 4096 })
  expect(scopeShares([a], 32768).get('a')?.low).toBe(cap.high_mb)
  expect(scopeShares([{ ...a, dir: null }], 8192).size).toBe(0)
})
