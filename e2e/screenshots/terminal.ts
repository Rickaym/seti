import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { paths } from '../tests/support/env.js'
import { expect } from '../tests/support/fixtures.js'
import { openHomeTerminal, run, screenOf, stopAllTerminals, terminalIn } from '../tests/support/terminal.js'
import { NOW } from './clock.js'
import { AGENTS, STOREFRONT } from './seed.js'

const BRANCH = 'fix/checkout-capture-retry'
const ORIGIN = path.join(paths.root, '.remotes', 'storefront.git')

/** A neutral prompt and git setup in the storefront checkout, then a clean screen. */
const SETUP = [
  `PS1='\\[\\e[1;34m\\]~/storefront\\[\\e[0m\\]$ '`,
  'export GIT_CONFIG_GLOBAL=/dev/null GIT_PAGER=cat',
  `cd ${STOREFRONT}`,
  'clear',
].join('; ')

const CAPTURE_BEFORE = `import { gateway } from '../payments/gateway'
import type { Order } from '../orders/types'

export async function captureCard(order: Order): Promise<string> {
  const result = await gateway.capture({
    amount: order.total,
    currency: order.currency,
    reference: order.id,
  })
  return result.captureId
}
`

const CAPTURE_AFTER = `import { gateway, GatewayTimeout } from '../payments/gateway'
import type { Order } from '../orders/types'
import { sleep } from '../util/sleep'

export const ATTEMPTS = 3
const BACKOFF_MS = [200, 800]

export async function captureCard(order: Order): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const result = await gateway.capture({
        amount: order.total,
        currency: order.currency,
        reference: order.id,
        idempotencyKey: \`capture-\${order.id}\`,
      })
      return result.captureId
    } catch (error) {
      if (!(error instanceof GatewayTimeout) || attempt === ATTEMPTS) {
        throw error
      }
      await sleep(BACKOFF_MS[attempt - 1] ?? 0)
    }
  }
}
`

const CAPTURE_TEST = `import { describe, expect, it } from 'vitest'
import { GatewayTimeout } from '../payments/gateway'
import { captureCard } from './capture'
import { fakeGateway, order } from './fixtures'

describe('captureCard', () => {
  it('retries a capture that timed out, with the same idempotency key', async () => {
    const gateway = fakeGateway([new GatewayTimeout(), { captureId: 'cap_1' }])
    await expect(captureCard(order())).resolves.toBe('cap_1')
    expect(gateway.keys()).toEqual(['capture-ord_1', 'capture-ord_1'])
  })

  it('gives up after the third timeout', async () => {
    fakeGateway([new GatewayTimeout(), new GatewayTimeout(), new GatewayTimeout()])
    await expect(captureCard(order())).rejects.toBeInstanceOf(GatewayTimeout)
  })
})
`

/** The storefront's history: main, and the checkout agent's branch on top of it. */
const COMMITS: [branch: string, file: string, text: string, subject: string][] = [
  ['main', 'src/checkout/capture.ts', CAPTURE_BEFORE, 'feat(checkout): capture cards on confirm'],
  ['main', 'src/cart/currency.ts', '// shopper currency\n', 'feat(cart): shopper currency'],
  ['main', 'package.json', '{ "name": "storefront" }\n', 'chore(deps): payments SDK 4.2'],
  ['main', 'src/checkout/saved-cards.ts', '// saved cards\n', 'feat(checkout): saved cards'],
  ['main', 'src/checkout/3ds.test.ts', '// 3-D Secure redirects\n', 'test: 3-D Secure redirects'],
  [BRANCH, 'src/checkout/capture.ts', CAPTURE_AFTER, 'fix(checkout): retry timed-out captures'],
  [BRANCH, 'src/checkout/capture.test.ts', CAPTURE_TEST, 'test(checkout): capture timeouts'],
]

function git(cwd: string, args: string[], minutesAgo = 0): void {
  const date = new Date(NOW - minutesAgo * 60_000).toISOString()
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- uses the git on the runner PATH
  execFileSync('git', ['-c', 'user.name=Acme Dev', '-c', 'user.email=dev@acme.example', ...args], {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: paths.home,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_DATE: date,
    },
  })
}

/** The storefront checkout the checkout agent works in, cloned from an origin that holds main. */
export function seedStorefront(): void {
  fs.mkdirSync(STOREFRONT, { recursive: true })
  git(STOREFRONT, ['init', '-q', '-b', 'main'])
  let current = 'main'
  COMMITS.forEach(([branch, file, text, subject], i) => {
    if (branch !== current) {
      fs.mkdirSync(path.dirname(ORIGIN), { recursive: true })
      git(paths.root, ['clone', '-q', '--bare', STOREFRONT, ORIGIN])
      git(STOREFRONT, ['remote', 'add', 'origin', ORIGIN])
      git(STOREFRONT, ['fetch', '-q', 'origin'])
      git(STOREFRONT, ['checkout', '-q', '-b', branch])
      current = branch
    }
    fs.mkdirSync(path.dirname(path.join(STOREFRONT, file)), { recursive: true })
    fs.writeFileSync(path.join(STOREFRONT, file), text)
    git(STOREFRONT, ['add', file])
    git(STOREFRONT, ['commit', '-q', '-m', subject], (COMMITS.length - i) * 90)
  })
}

async function enterRepo(scope: Locator): Promise<void> {
  await run(scope, SETUP)
  await expect(screenOf(scope)).toHaveText(/^~\/storefront\$\s*$/u)
}

/** The checkout agent's drawer on its Terminal tab, showing its branch and what it changed. */
export async function drawerTerminal(page: Page): Promise<void> {
  await stopAllTerminals(page.request)
  await page.goto(`/#agents/${AGENTS.checkout}`)
  await openHomeTerminal(page)
  const terminal = terminalIn(page)
  await enterRepo(terminal)
  await run(terminal, 'git status -sb')
  await expect(screenOf(terminal)).toContainText(`## ${BRANCH}`)
  await run(terminal, "git log --format='%h %s' -6")
  await expect(screenOf(terminal)).toContainText('saved cards')
  await run(terminal, 'git diff --numstat origin/main')
  await expect(screenOf(terminal)).toContainText('src/checkout/capture.test.ts')
}
