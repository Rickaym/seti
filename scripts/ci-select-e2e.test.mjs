import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { changedLines, importersOf } from './lib/e2e-graph.mjs'
import { readMap, staleness } from './lib/e2e-inputs.mjs'
import { GLOBAL_SHARE, planShards, selectSpecs } from './lib/e2e-select.mjs'
import { decodeMap, encodeMap } from './lib/impact-map.mjs'

/** @typedef {import('./lib/e2e-select.mjs').Inputs} Inputs */
/** @typedef {import('./lib/e2e-select.mjs').Change} Change */

const SPECS = ['card.spec.ts', 'card.phone.spec.ts', 'chat.spec.ts', 'settings.spec.ts', 'smoke.spec.ts', 'new.spec.ts']

/** Twenty mapped specs, so 15 of them is exactly the global share and 14 is just below it. */
const MAPPED = ['card.spec.ts', 'card.phone.spec.ts', 'chat.spec.ts', 'settings.spec.ts', 'smoke.spec.ts'].concat(
  Array.from({ length: 15 }, (_, i) => `extra-${String(i)}.spec.ts`),
)

/**
 * @param {Partial<Inputs>} [overrides]
 * @returns {Inputs}
 */
function inputs(overrides = {}) {
  return {
    changes: [],
    map: {
      commit: 'abc',
      builtAt: '2026-12-11T00:00:00Z',
      specs: MAPPED,
      files: new Map([
        ['ui/src/Card.tsx', new Set(['card.spec.ts', 'card.phone.spec.ts'])],
        ['ui/src/Chat.tsx', new Set(['chat.spec.ts'])],
        ['ui/src/Shell.tsx', new Set(MAPPED.slice(0, 15))],
        ['ui/src/Panel.tsx', new Set(MAPPED.slice(0, 14))],
        ['ui/src/labels.ts', new Set(['settings.spec.ts'])],
      ]),
    },
    stale: null,
    drift: [],
    specs: SPECS,
    uiImporters: new Map([
      ['ui/src/labels.ts', new Set(['ui/src/Chat.tsx'])],
      ['ui/src/fresh.ts', new Set(['ui/src/Card.tsx'])],
      ['ui/src/Card.tsx', new Set(['ui/src/Shell.tsx'])],
    ]),
    e2eImporters: new Map([
      ['e2e/tests/support/card.ts', new Set(['e2e/tests/card.spec.ts', 'e2e/tests/support/both.ts'])],
      ['e2e/tests/support/both.ts', new Set(['e2e/tests/chat.spec.ts'])],
    ]),
    e2eSources: new Map([
      ['e2e/tests/card.spec.ts', ["import { openCard } from './support/card.js'", 'openCard()']],
      ['e2e/tests/support/both.ts', ["import { closeCard } from './card.js'", 'export const both = () => closeCard()']],
      ['e2e/tests/chat.spec.ts', ["import { both } from './support/both.js'", 'both()']],
    ]),
    overrides: {},
    smoke: ['smoke.spec.ts'],
    ...overrides,
  }
}

/**
 * @param {string} path
 * @param {Partial<Change>} [rest]
 * @returns {Change}
 */
const change = (path, rest = {}) => ({ path, status: 'modified', topLevel: false, reach: null, ...rest })

describe('selectSpecs', () => {
  it('runs the specs that ran a changed component, the smoke set and unmapped specs', () => {
    const picked = selectSpecs(inputs({ changes: [change('ui/src/Card.tsx')] }))
    assert.equal(picked.all, false)
    assert.deepEqual(picked.specs, ['card.phone.spec.ts', 'card.spec.ts', 'new.spec.ts', 'smoke.spec.ts'])
  })

  it('treats a file as global from three quarters of the mapped specs', () => {
    assert.equal(GLOBAL_SHARE, 0.75)
    const at = selectSpecs(inputs({ changes: [change('ui/src/Shell.tsx')] }))
    assert.equal(at.all, true)
    assert.match(at.reasons[0]?.rule ?? '', /global: 15 of 20/)
  })

  it('runs only the specs that reach a file just below the global share', () => {
    const below = selectSpecs(inputs({ changes: [change('ui/src/Panel.tsx')] }))
    assert.equal(below.all, false)
    assert.deepEqual(below.reasons[0]?.specs, MAPPED.slice(0, 14))
  })

  it('runs everything for server, shared, mods, packages, workflows, lockfiles and styles', () => {
    for (const path of [
      'server/src/app.ts',
      'shared/src/index.ts',
      'mods/pad/ui.tsx',
      'packages/mod-api/src/index.ts',
      '.github/workflows/ci.yml',
      'pnpm-lock.yaml',
      'ui/package.json',
      'ui/src/App.css',
      'ui/src/components/theme/themes/calm.css',
      'ui/src/components/ui/button.tsx',
      'e2e/playwright.config.ts',
      'e2e/package.json',
      'mods/vim/package.json',
      'site/package.json',
      'ea/uv.lock',
      '.github/actions/setup/action.yml',
      'scripts/ci-select-e2e.mjs',
      'scripts/lib/e2e-select.mjs',
      'scripts/e2e-impact.mjs',
    ]) {
      assert.equal(selectSpecs(inputs({ changes: [change(path)] })).all, true, path)
    }
  })

  it('runs everything when the map is stale or missing', () => {
    assert.equal(selectSpecs(inputs({ stale: 'too old', changes: [change('ui/src/Card.tsx')] })).all, true)
    assert.equal(selectSpecs(inputs({ map: null, stale: 'none', changes: [change('ui/src/Card.tsx')] })).all, true)
  })

  it('a changed spec runs itself, and a deleted one runs nothing of its own', () => {
    const picked = selectSpecs(inputs({ changes: [change('e2e/tests/chat.spec.ts')] }))
    assert.ok(picked.specs.includes('chat.spec.ts'))
    const gone = selectSpecs(inputs({ changes: [change('e2e/tests/old.spec.ts', { status: 'deleted' })] }))
    assert.deepEqual(gone.specs, ['new.spec.ts', 'smoke.spec.ts'])
  })

  it('a support helper runs the specs that import it, through other helpers', () => {
    const picked = selectSpecs(inputs({ changes: [change('e2e/tests/support/card.ts')] }))
    assert.ok(picked.specs.includes('card.spec.ts'))
    assert.ok(picked.specs.includes('chat.spec.ts'))
    assert.ok(!picked.specs.includes('settings.spec.ts'))
  })

  it('a changed helper runs only the specs that use what it changed', () => {
    const open = change('e2e/tests/support/card.ts', { reach: { names: new Set(['openCard']), bare: false } })
    assert.deepEqual(selectSpecs(inputs({ changes: [open] })).reasons[0]?.specs, ['card.spec.ts'])
    const close = change('e2e/tests/support/card.ts', { reach: { names: new Set(['closeCard']), bare: false } })
    assert.deepEqual(selectSpecs(inputs({ changes: [close] })).reasons[0]?.specs, ['chat.spec.ts'])
    const bare = change('e2e/tests/support/card.ts', { reach: { names: new Set(), bare: true } })
    assert.equal(selectSpecs(inputs({ changes: [bare] })).reasons[0]?.specs.length, 2)
  })

  it('a support file no spec imports runs everything', () => {
    assert.equal(selectSpecs(inputs({ changes: [change('e2e/tests/support/fake-claude.ts')] })).all, true)
  })

  it('a new UI file runs the specs of its nearest importer that ran', () => {
    const picked = selectSpecs(inputs({ changes: [change('ui/src/fresh.ts', { status: 'added' })] }))
    assert.equal(picked.all, false)
    assert.ok(picked.specs.includes('card.spec.ts'))
    assert.ok(!picked.specs.includes('chat.spec.ts'))
  })

  it('a UI file the map has not seen, with no importer it has, runs everything', () => {
    assert.equal(selectSpecs(inputs({ changes: [change('ui/src/orphan.ts', { status: 'added' })] })).all, true)
    assert.equal(selectSpecs(inputs({ changes: [change('ui/src/orphan.ts')] })).all, true)
  })

  it('a top-level change also runs the specs of its importers', () => {
    const inside = selectSpecs(inputs({ changes: [change('ui/src/labels.ts')] }))
    assert.ok(!inside.specs.includes('chat.spec.ts'))
    const top = selectSpecs(inputs({ changes: [change('ui/src/labels.ts', { topLevel: true })] }))
    assert.ok(top.specs.includes('settings.spec.ts'))
    assert.ok(top.specs.includes('chat.spec.ts'))
  })

  it('a top-level change whose importer is global runs everything', () => {
    assert.equal(selectSpecs(inputs({ changes: [change('ui/src/Card.tsx', { topLevel: true })] })).all, true)
  })

  it('leaves docs, EA, unit tests and non-suite e2e files out', () => {
    const picked = selectSpecs(
      inputs({
        changes: [
          change('docs/protocol.md'),
          change('ea/src/seti_ea/tools.py'),
          change('ui/src/Card.test.tsx'),
          change('e2e/shard-times.json'),
          change('scripts/lint.mjs'),
        ],
      }),
    )
    assert.deepEqual(picked, { all: false, specs: [], reasons: [] })
  })

  it('adds the always-together overrides', () => {
    const picked = selectSpecs(
      inputs({ changes: [change('ui/src/Chat.tsx')], overrides: { 'ui/src/': ['settings.spec.ts'] } }),
    )
    assert.ok(picked.specs.includes('settings.spec.ts'))
  })

  it('a UI change also runs the specs whose own file or helpers changed since the map', () => {
    const drift = [change('e2e/tests/settings.spec.ts'), change('e2e/tests/support/both.ts')]
    const picked = selectSpecs(inputs({ drift, changes: [change('ui/src/Card.tsx')] }))
    assert.ok(picked.specs.includes('settings.spec.ts'))
    assert.ok(picked.specs.includes('chat.spec.ts'))
    const specOnly = selectSpecs(inputs({ drift, changes: [change('e2e/tests/card.spec.ts')] }))
    assert.ok(!specOnly.specs.includes('settings.spec.ts'))
  })

  it('a UI change runs the specs of a direct importer that changed since the map', () => {
    const drift = [change('ui/src/Chat.tsx')]
    const picked = selectSpecs(inputs({ drift, changes: [change('ui/src/labels.ts')] }))
    assert.ok(picked.specs.includes('chat.spec.ts'))
    const global = selectSpecs(inputs({ drift: [change('ui/src/Shell.tsx')], changes: [change('ui/src/Card.tsx')] }))
    assert.equal(global.all, true)
  })

  it('runs everything for an unknown path', () => {
    assert.equal(selectSpecs(inputs({ changes: [change('new-folder/x.ts')] })).all, true)
  })
})

describe('the impact map on disk', () => {
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'impact-map-'))
  after(() => {
    fs.rmSync(dir, { recursive: true })
  })

  it('reads as no map when the file is missing, unnamed or from another version', () => {
    assert.equal(readMap(join(dir, 'missing.json')), null)
    assert.equal(readMap(''), null)
    const old = join(dir, 'old.json')
    fs.writeFileSync(old, JSON.stringify({ commit: 'abc', builtAt: '2026-12-11T00:00:00Z', specs: [], files: {} }))
    assert.equal(readMap(old), null)
  })

  it('is stale when older than four days or built on a commit this clone lacks', () => {
    const map = { commit: 'abc', builtAt: '2026-12-01T00:00:00Z', specs: MAPPED, files: new Map() }
    assert.match(staleness(map, 'HEAD', new Date('2026-12-06T00:00:00Z')) ?? '', /5\.0 days old/)
    const lost = { ...map, commit: '0'.repeat(40) }
    assert.match(staleness(lost, 'HEAD', new Date('2026-12-02T00:00:00Z')) ?? '', /not in this clone/)
  })
})

describe('planShards', () => {
  const times = { 'desktop card.spec.ts': 300, 'iphone-15 card.phone.spec.ts': 100, 'pixel-7 card.phone.spec.ts': 100 }

  it('sizes inline and split shards by measured time', () => {
    const plan = planShards({ all: false, specs: ['card.spec.ts', 'card.phone.spec.ts'], reasons: [] }, times, 240)
    assert.deepEqual(plan, { inline: 3, split: 1, seconds: { inline: 500, split: 300 } })
  })

  it('never makes more shards than spec files', () => {
    const plan = planShards({ all: false, specs: ['card.spec.ts'], reasons: [] }, times, 100)
    assert.equal(plan.inline, 1)
    assert.equal(plan.split, 1)
  })

  it('runs no split shard for phone specs alone, and the full matrix for everything', () => {
    assert.equal(planShards({ all: false, specs: ['card.phone.spec.ts'], reasons: [] }, times, 240).split, 0)
    const full = planShards({ all: true, specs: [], reasons: [] }, times, 240)
    assert.equal(full.inline, 12)
    assert.equal(full.split, 6)
  })
})

describe('changedLines', () => {
  it('reads the changed lines of a zero-context diff', () => {
    const diff = '@@ -3,2 +3 @@ x\n-a\n-b\n+c\n@@ -9,0 +9,2 @@\n+d\n+e\n'
    assert.deepEqual(changedLines(diff), { before: [3, 4], after: [3, 9, 10] })
  })
})

describe('importersOf', () => {
  it('resolves the alias, relative paths, .js suffixes and lazy imports', () => {
    const graph = importersOf(
      new Map([
        ['ui/src/App.tsx', "import { A } from '@/a'\nconst B = lazy(() => import('./b/index'))"],
        ['ui/src/a.ts', "export * from './c'"],
        ['ui/src/b/index.tsx', ''],
        ['ui/src/c.tsx', ''],
        ['e2e/tests/x.spec.ts', "import { h } from './support/h.js'"],
        ['e2e/tests/support/h.ts', "import y from 'node:fs'"],
      ]),
    )
    assert.deepEqual([...(graph.get('ui/src/a.ts') ?? [])], ['ui/src/App.tsx'])
    assert.deepEqual([...(graph.get('ui/src/b/index.tsx') ?? [])], ['ui/src/App.tsx'])
    assert.deepEqual([...(graph.get('ui/src/c.tsx') ?? [])], ['ui/src/a.ts'])
    assert.deepEqual([...(graph.get('e2e/tests/support/h.ts') ?? [])], ['e2e/tests/x.spec.ts'])
  })
})

describe('impact map', () => {
  it('round-trips through its bitset encoding', () => {
    const map = {
      commit: 'abc',
      builtAt: '2026-12-11T00:00:00Z',
      specs: MAPPED,
      files: new Map([['ui/src/Card.tsx', new Set(['card.spec.ts', 'extra-4.spec.ts'])]]),
    }
    assert.deepEqual(decodeMap(encodeMap(map)), map)
  })
})
