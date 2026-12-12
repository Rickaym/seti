import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { reachOfLines, reachOfNames, touchesTopLevel } from './lib/e2e-statements.mjs'

const FILE = [
  "import { x } from './x'",
  '',
  'export const LABELS = {',
  "  agents: 'Agents',",
  '}',
  '',
  '/** Says hello. */',
  'export function hello(name: string) {',
  '  return `${LABELS.agents} ${name}`',
  '}',
  '',
  'export const Card = ({ name }: Props) => {',
  '  return `${HINT} ${name}`',
  '}',
  'type Props = {',
  '  name: string',
  '}',
  "const HINT = 'Optional'",
  "const PREFIX = 'Seti'",
  'export const TITLE = `${PREFIX} title`',
  "register('card')",
]

describe('touchesTopLevel', () => {
  it('tells exported values from function bodies, types, imports and comments', () => {
    assert.equal(touchesTopLevel(FILE, [4]), true)
    assert.equal(touchesTopLevel(FILE, [3]), true)
    assert.equal(touchesTopLevel(FILE, [9]), false)
    assert.equal(touchesTopLevel(FILE, [13]), false)
    assert.equal(touchesTopLevel(FILE, [16]), false)
    assert.equal(touchesTopLevel(FILE, [1, 7]), false)
  })

  it('a private constant reaches importers only through an exported value', () => {
    assert.equal(touchesTopLevel(FILE, [18]), false)
    assert.equal(touchesTopLevel(FILE, [19]), true)
  })

  it('a bare statement runs on import', () => {
    assert.equal(touchesTopLevel(FILE, [21]), true)
  })
})

describe('reach', () => {
  it('follows the declarations that read a changed one', () => {
    const reach = reachOfLines(FILE, [18])
    assert.deepEqual(
      [...reach.names].sort((a, b) => a.localeCompare(b)),
      ['Card', 'HINT'],
    )
    assert.equal(reach.bare, false)
  })

  it('starts from the declarations that name an import', () => {
    const reach = reachOfNames(FILE, new Set(['x']))
    assert.deepEqual([...reach.names], [])
    assert.equal(reachOfNames(FILE, new Set(['register'])).bare, true)
    assert.deepEqual(
      [...reachOfNames(FILE, new Set(['x', 'LABELS'])).names].sort((a, b) => a.localeCompare(b)),
      ['hello', 'LABELS'],
    )
  })
})
