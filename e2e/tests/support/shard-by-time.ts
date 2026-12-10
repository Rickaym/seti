import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FullConfig, Reporter, Suite, TestCase, TestResult, TestRun } from '@playwright/test/reporter'

/** Seconds each spec file took per project, keyed `<project> <file>`, from a measured CI run. */
const TIMES_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../shard-times.json')

interface Group {
  key: string
  suite: Suite
  seconds: number
}

function groupKey(project: string, file: string): string {
  return `${project} ${file.split(path.sep).join('/')}`
}

/** Every spec file of every project, weighted by its measured time or, if new, its test count. */
async function groups(root: Suite): Promise<Group[]> {
  const times = JSON.parse(await fs.promises.readFile(TIMES_FILE, 'utf8')) as Record<string, number>
  const files = root.suites.flatMap((project) =>
    project.suites.map((suite) => ({ key: groupKey(project.title, suite.title), suite })),
  )
  let knownSeconds = 0
  let knownTests = 0
  for (const { key, suite } of files) {
    const seconds = times[key]
    if (seconds !== undefined) {
      knownSeconds += seconds
      knownTests += suite.allTests().length
    }
  }
  const perTest = knownTests === 0 ? 1 : knownSeconds / knownTests
  return files.map(({ key, suite }) => ({ key, suite, seconds: times[key] ?? perTest * suite.allTests().length }))
}

/**
 * Splits whole spec files across shards by measured time, longest first onto the least loaded
 * shard, so every shard of a run computes the same split and each file runs in exactly one.
 */
function assignShards(weights: { key: string; seconds: number }[], total: number): Map<string, number> {
  const loads = Array.from({ length: total }, () => 0)
  const shardOf = new Map<string, number>()
  const order = [...weights].sort((a, b) => {
    if (a.seconds !== b.seconds) {
      return b.seconds - a.seconds
    }
    return a.key < b.key ? -1 : 1
  })
  for (const { key, seconds } of order) {
    const shard = loads.indexOf(Math.min(...loads))
    loads[shard] = (loads[shard] ?? 0) + seconds
    shardOf.set(key, shard + 1)
  }
  return shardOf
}

/** Shards by spec time, not test count; writes each file's time to the file SETI_E2E_TIMES names. */
export default class ShardByTime implements Reporter {
  private readonly seconds = new Map<string, number>()

  async preprocess({ config, suite, testRun }: { config: FullConfig; suite: Suite; testRun: TestRun }): Promise<void> {
    const shard = config.shard
    if (shard === null) {
      return
    }
    testRun.skipSharding()
    const all = await groups(suite)
    const shardOf = assignShards(all, shard.total)
    for (const group of all) {
      if (shardOf.get(group.key) !== shard.current) {
        testRun.exclude(group.suite)
      }
    }
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const [, project, file] = test.titlePath()
    if (result.retry === 0 && project !== undefined && file !== undefined) {
      const key = groupKey(project, file)
      this.seconds.set(key, (this.seconds.get(key) ?? 0) + result.duration / 1000)
    }
  }

  onEnd(): void {
    const out = process.env.SETI_E2E_TIMES
    if (out === undefined || out === '') {
      return
    }
    const rounded = [...this.seconds].map(([key, seconds]) => [key, Math.max(1, Math.round(seconds))])
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, `${JSON.stringify(Object.fromEntries(rounded), null, 2)}\n`)
  }

  printsToStdio(): boolean {
    return false
  }
}
