import fs from 'node:fs'
import path from 'node:path'
import { defineConfig } from '@playwright/test'
import { CACHE } from './support/stack.js'

const stamp = new Date().toISOString().replace(/[:.]/g, '-')
process.env.PILOT_RESULTS ??= path.join(CACHE, 'runs', stamp)
fs.mkdirSync(process.env.PILOT_RESULTS, { recursive: true })

/** Live call pilots on a private Seti and EA, real Chrome and real speech; see docs/pilot.md. */
export default defineConfig({
  testDir: '.',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 600_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  outputDir: path.join(process.env.PILOT_RESULTS, 'playwright'),
  projects: [
    { name: 'desktop', testMatch: /desktop(-[a-z]+)?\.spec\.ts$/ },
    { name: 'android', testMatch: /android\.spec\.ts$/ },
  ],
})
