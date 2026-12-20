import { execFile } from 'node:child_process'
import os from 'node:os'
import { promisify } from 'node:util'
import { AGENT_CPU_WEIGHT } from '@seti/shared'
import type { ScopeLimits } from './memory-scope.js'

/** Best-effort reclaim protection for agents together. The rest stays unprotected for the host. */
const PROTECTED_SHARE = 0.5

/** One share per agent, split between its processes. Docker's slice also needs the aggregate
 * protection because cgroup v2 limits protection through every ancestor. Neither setting
 * reserves idle capacity or changes a hard CPU, RAM or swap limit. */
export function scopeShares(scopes: readonly ScopeLimits[], memoryMb: number) {
  const groups = new Map<string, ScopeLimits[]>()
  for (const scope of scopes) {
    if (scope.dir === null) {
      continue
    }
    const id = scope.plan.taskId
    const group = groups.get(id) ?? []
    group.push(scope)
    groups.set(id, group)
  }
  const shares = new Map<string, { scope: ScopeLimits; weight: number; low: number }>()
  for (const group of groups.values()) {
    const budget = Math.min(Math.floor((memoryMb * PROTECTED_SHARE) / groups.size), ...group.map((s) => s.cap.high_mb))
    const low = Math.floor(budget / group.length)
    const weight = Math.max(1, Math.floor(AGENT_CPU_WEIGHT / group.length))
    for (const scope of group) {
      shares.set(scope.unit, { scope, weight, low })
      if (scope.slice !== undefined) {
        shares.set(scope.slice, { scope, weight: AGENT_CPU_WEIGHT, low: budget })
      }
    }
  }
  return shares
}

const run = promisify(execFile)
const applied = new Map<string, string>()
let balancing = false
let nextBalance = 0

async function balance(live: ReadonlyMap<string, ScopeLimits>): Promise<void> {
  balancing = true
  try {
    const shares = scopeShares([...live.values()], os.totalmem() / 1024 ** 2)
    for (const unit of applied.keys()) {
      if (!shares.has(unit)) {
        applied.delete(unit)
      }
    }
    for (const [unit, { scope, weight, low }] of shares) {
      const { host } = scope.plan
      const properties = [`MemoryLow=${String(low)}M`]
      if (host.cpu) {
        properties.push(`CPUWeight=${String(weight)}`)
      }
      const key = properties.join(' ')
      if (applied.get(unit) === key || !live.has(scope.unit)) {
        continue
      }
      try {
        await run(host.systemctl, ['--user', 'set-property', '--runtime', unit, ...properties], {
          env: { PATH: process.env.PATH ?? '', XDG_RUNTIME_DIR: host.runtimeDir },
          timeout: 3000,
        })
        applied.set(unit, key)
      } catch {
        // A scope can exit during set-property. A live one gets another try on the next pass.
      }
    }
  } finally {
    balancing = false
    nextBalance = Date.now() + 5000
  }
}

export function balanceScopes(live: ReadonlyMap<string, ScopeLimits>): void {
  if (live.size === 0) {
    applied.clear()
  } else if (process.env.SETI_ELASTIC_SCOPES === '1' && !balancing && Date.now() >= nextBalance) {
    void balance(live)
  }
}
