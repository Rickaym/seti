import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cacheKey, cacheName, changedProjects, outermost, wholeProjects } from './lib/lint-targets.mjs'

describe('lint targets', () => {
  it('keeps only the outermost project directories', () => {
    assert.deepEqual(outermost(['.', 'ui', 'ui/sw', 'packages/mod-api']), ['ui', 'packages/mod-api'])
  })

  it('lints the root without the project directories', () => {
    const projects = wholeProjects(['ui'], ['a.js', 'ui/x.ts', 'ui/y.ts'])
    assert.deepEqual(projects, [
      { label: 'ui', targets: ['ui'], size: 2 },
      { label: '.', targets: ['.', '--ignore-pattern', 'ui/**'], size: 1 },
    ])
  })

  it('groups changed source files by their project and skips other files', () => {
    const projects = changedProjects(['ui', 'server'], ['ui/a.tsx', 'docs/x.md', 'scripts/s.mjs', 'ui/b.ts'])
    assert.deepEqual(projects, [
      { label: 'ui', targets: ['ui/a.tsx', 'ui/b.ts'], size: 2 },
      { label: '.', targets: ['scripts/s.mjs'], size: 1 },
    ])
  })

  it('does not match a project by a shared name prefix', () => {
    assert.deepEqual(changedProjects(['ui'], ['uikit/a.ts']), [{ label: '.', targets: ['uikit/a.ts'], size: 1 }])
  })

  it('names one cache file per project', () => {
    assert.equal(cacheName('.'), 'root.json')
    assert.equal(cacheName('packages/mod-api'), 'packages-mod-api.json')
  })

  it('changes the key when any input changes, not when their order does', () => {
    const config = { path: 'eslint.config.js', content: 'a' }
    const typescript = { path: 'node_modules/typescript/package.json', content: '6.0.3' }
    assert.equal(cacheKey([config, typescript]), cacheKey([typescript, config]))
    assert.notEqual(cacheKey([config, typescript]), cacheKey([config, { ...typescript, content: '7.0.2' }]))
  })
})
