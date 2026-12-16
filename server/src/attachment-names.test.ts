import { ATTACHMENT_NAME_MAX, attachmentNameProblem, safeFileName } from '@seti/shared'
import { describe, expect, it } from 'vitest'

describe('safeFileName', () => {
  it.each([
    ['../../etc/passwd', null, 'passwd'],
    ['C:\\Users\\ada\\shot.png', null, 'shot.png'],
    ['.env', null, 'env'],
    ['my report (final).pdf', null, 'my-report-final.pdf'],
    ['\u00dcn\u00efcode \u0444\u0430\u0439\u043b.txt', null, '\u00dcn\u00efcode-\u0444\u0430\u0439\u043b.txt'],
    ['', 'png', 'file.png'],
    ['scan', 'pdf', 'scan.pdf'],
  ])('makes %j safe', (name, ext, safe) => {
    expect(safeFileName(name, ext)).toBe(safe)
  })

  it('keeps long names short, with their extension', () => {
    const name = safeFileName(`${'a'.repeat(300)}.json`, null)
    expect(name.length).toBeLessThanOrEqual(ATTACHMENT_NAME_MAX)
    expect(name.endsWith('.json')).toBe(true)
  })
})

describe('attachmentNameProblem', () => {
  it.each([
    ['', 'Give the file a name'],
    ['   ', 'Give the file a name'],
    ['notes/a.txt', 'A name cannot hold / or \\'],
    ['notes\\a.txt', 'A name cannot hold / or \\'],
    ['a\u0000.txt', 'A name cannot hold control characters'],
    ['a\nb.txt', 'A name cannot hold control characters'],
    [`${'a'.repeat(ATTACHMENT_NAME_MAX - 3)}.txt`, 'Keep the name to 100 characters'],
  ])('refuses %j', (name, problem) => {
    expect(attachmentNameProblem(name)).toBe(problem)
  })

  it('takes a plain name, a name without an extension and one at the limit', () => {
    for (const name of ['retry-loop.py', 'Makefile', `${'a'.repeat(ATTACHMENT_NAME_MAX - 4)}.txt`]) {
      expect(attachmentNameProblem(name)).toBeNull()
    }
  })
})
