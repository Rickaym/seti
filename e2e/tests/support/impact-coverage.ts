import fs from 'node:fs'
import path from 'node:path'
import type { BrowserContext, CDPSession, Page, TestInfo } from '@playwright/test'

/** Where each spec's executed functions go; unset, specs collect nothing. */
const OUT_DIR = process.env.SETI_E2E_COVERAGE ?? ''

export const collectsCoverage = OUT_DIR !== ''

interface FunctionCoverage {
  ranges: { startOffset: number; endOffset: number; count: number }[]
}

interface ScriptCoverage {
  url: string
  functions: FunctionCoverage[]
}

/** Offsets of the functions each built asset ran, per spec file, for this worker's lifetime. */
const seen = new Map<string, Map<string, Set<number>>>()

async function startCoverage(context: BrowserContext, page: Page): Promise<CDPSession | null> {
  try {
    const session = await context.newCDPSession(page)
    await session.send('Profiler.enable')
    await session.send('Profiler.startPreciseCoverage', { callCount: false, detailed: false })
    return session
  } catch {
    return null
  }
}

/** The start offsets of functions that ran, leaving out each script's own top level. */
function ranFunctions(script: ScriptCoverage): number[] {
  return script.functions.flatMap(({ ranges }) => {
    const whole = ranges[0]
    return whole !== undefined && whole.count > 0 && whole.startOffset > 0 ? [whole.startOffset] : []
  })
}

async function takeCoverage(session: CDPSession, origin: string, into: Map<string, Set<number>>): Promise<void> {
  try {
    const { result } = (await session.send('Profiler.takePreciseCoverage')) as { result: ScriptCoverage[] }
    for (const script of result) {
      const url = URL.canParse(script.url) ? new URL(script.url) : null
      if (url?.origin !== origin || !url.pathname.startsWith('/assets/') || !url.pathname.endsWith('.js')) {
        continue
      }
      const asset = url.pathname.slice(1)
      const offsets = into.get(asset) ?? new Set<number>()
      for (const offset of ranFunctions(script)) {
        offsets.add(offset)
      }
      into.set(asset, offsets)
    }
    await session.detach()
  } catch {
    // A page that closed before the test ended keeps what it ran to itself.
  }
}

function write(spec: string, project: string): void {
  const assets = seen.get(spec)
  if (assets === undefined) {
    return
  }
  const data = Object.fromEntries([...assets].map(([asset, offsets]) => [asset, [...offsets].sort((a, b) => a - b)]))
  const file = path.join(OUT_DIR, `${project}~${spec}~${String(process.pid)}.json`)
  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(file, JSON.stringify({ spec, assets: data }))
}

interface Recording {
  context: BrowserContext
  page: Page
  /** The origin Seti serves its built assets from. */
  origin: string
  testInfo: TestInfo
}

/** Records which built functions every page of the test ran, for the e2e impact map. */
export async function recordCoverage(
  { context, page, origin, testInfo }: Recording,
  run: () => Promise<void>,
): Promise<void> {
  const sessions = [Promise.resolve(await startCoverage(context, page))]
  const onPage = (opened: Page) => {
    sessions.push(startCoverage(context, opened))
  }
  context.on('page', onPage)
  await run()
  context.off('page', onPage)
  const spec = path.basename(testInfo.file)
  const assets = seen.get(spec) ?? new Map<string, Set<number>>()
  seen.set(spec, assets)
  for (const session of await Promise.all(sessions)) {
    if (session !== null) {
      await takeCoverage(session, origin, assets)
    }
  }
  write(spec, testInfo.project.name)
}
