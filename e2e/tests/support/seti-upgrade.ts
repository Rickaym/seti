import type { Page } from '@playwright/test'
import type { SetiReleaseNotes, SetiUpgradeRun, SetiUpgradeStatus, UpgradeStage } from '@seti/shared'
import { releaseUpdate, serveReleaseUpdate } from './release-update.js'

export const RUNNING = '9.0.0'

const FAILED_LOG = [
  '==> Restarting',
  '==> Checking that it runs',
  'Seti did not answer /api/ping within 180s',
  '  FAIL  Upgrade failed; Seti 9.0.0 runs again.',
]

/** A release install under systemd as the page sees it, whose upgrade the test moves step by step. */
export interface FakeRunner {
  /** The bodies Update sent. */
  posted: unknown[]
  step: (stage: UpgradeStage) => void
  /** Seti restarts: requests get no answer until the next step or end. */
  restart: () => void
  end: (outcome: 'succeeded' | 'failed') => void
}

/** Serves the newer release in About and a faked upgrade route, with `turns` agents mid-turn. */
export async function fakeUpgrade(
  page: Page,
  version: string,
  { notes, turns }: { notes: SetiReleaseNotes[]; turns: number },
): Promise<FakeRunner> {
  await serveReleaseUpdate(page, releaseUpdate(version, notes))
  const release = { version, url: `https://github.com/owner/seti/releases/tag/v${version}`, notes }
  let run: SetiUpgradeRun | null = null
  let down = false
  const posted: unknown[] = []
  await page.route('**/api/system/upgrade', async (route) => {
    if (route.request().method() === 'POST') {
      posted.push(route.request().postDataJSON())
      run = {
        id: 'fake-run',
        from: RUNNING,
        to: version,
        started_at: new Date().toISOString(),
        stage: null,
        verification: null,
        outcome: 'running',
        running: null,
        ended_at: null,
        log_tail: [],
      }
      await route.fulfill({ json: { data: run } })
      return
    }
    if (down) {
      await route.abort('connectionrefused')
      return
    }
    const status: SetiUpgradeStatus = { unavailable: null, release, running_turns: turns, run }
    await route.fulfill({ json: { data: status } })
  })
  const change = (next: Partial<SetiUpgradeRun>) => {
    if (run !== null) {
      run = { ...run, ...next }
    }
  }
  return {
    posted,
    step: (stage) => {
      down = false
      change({ stage })
    },
    restart: () => {
      change({ stage: 'restarting' })
      down = true
    },
    end: (outcome) => {
      down = false
      const failed = outcome === 'failed'
      change({
        stage: 'checking',
        verification: failed ? 'checksum' : 'attestation',
        outcome,
        running: failed ? RUNNING : version,
        ended_at: new Date().toISOString(),
        log_tail: failed ? FAILED_LOG : [],
      })
    },
  }
}
