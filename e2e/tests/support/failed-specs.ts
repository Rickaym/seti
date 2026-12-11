import fs from 'node:fs'
import path from 'node:path'
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'

/** Writes the spec files with a test that failed every attempt to the file SETI_E2E_FAILED names. */
export default class FailedSpecs implements Reporter {
  private readonly failed = new Set<string>()

  onTestEnd(test: TestCase, result: TestResult): void {
    if (result.retry === test.retries && test.outcome() === 'unexpected') {
      this.failed.add(path.basename(test.location.file))
    }
  }

  onEnd(): void {
    const out = process.env.SETI_E2E_FAILED
    if (out === undefined || out === '') {
      return
    }
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, `${JSON.stringify([...this.failed].sort((a, b) => a.localeCompare(b)))}\n`)
  }

  printsToStdio(): boolean {
    return false
  }
}
