import type { ChangedFile } from '@seti/shared'
import { expect, it } from 'vitest'
import { wantedFile } from '../diff/diff-focus'
import { changeTarget } from './panel-changes'

it('resolves both root repositories and child clones without splitting the file path', () => {
  expect(changeTarget('w', 'src/main.ts')).toEqual({ root: 'w', path: 'src/main.ts', type: 'file' })
  expect(changeTarget('w:api:v2', 'src/main.ts')).toEqual({ root: 'w', path: 'api:v2/src/main.ts', type: 'file' })
})

it('prefers the requested path when a shorter suffix also changed', () => {
  const file: ChangedFile = { path: 'main.ts', old_path: null, status: 'modified', added: 1, removed: 1 }
  const nested = { ...file, path: 'src/main.ts' }
  expect(wantedFile([file, nested], nested.path)).toBe(nested)
})
