import { agentFolder, cleanFolderPath, folderKey, renamedFolder } from '@seti/shared'
import { describe, expect, it } from 'vitest'

describe('cleanFolderPath', () => {
  it('keeps case, trims each name and folds the path onto one plain line', () => {
    expect(cleanFolderPath('Customers/Acme')).toEqual({ path: 'Customers/Acme' })
    expect(cleanFolderPath('  Customers /  Acme ')).toEqual({ path: 'Customers/Acme' })
    expect(cleanFolderPath('Big\n  Clients')).toEqual({ path: 'Big Clients' })
    expect(cleanFolderPath('Re\u200Bsearch\u202E')).toEqual({ path: 'Research' })
    expect(cleanFolderPath('x'.repeat(32))).toEqual({ path: 'x'.repeat(32) })
  })

  it('refuses an empty path, an end slash, an empty name, a third level and a long name', () => {
    for (const raw of ['', '  ', '\u200B', '/Acme', 'Acme/', '/', 'A//B', 'A/ /B', 'A/B/C', 'x'.repeat(33)]) {
      expect(cleanFolderPath(raw), JSON.stringify(raw)).toHaveProperty('error')
    }
  })

  it('parses a request field to the cleaned path or a 400 with the rule', () => {
    expect(agentFolder.parse(' Ops ')).toBe('Ops')
    const refused = agentFolder.safeParse('A/B/C')
    expect(refused.success).toBe(false)
    expect(refused.error?.issues[0]?.message).toMatch(/2 levels deep/)
  })
})

describe('renamedFolder', () => {
  it('renames the folder and the folders under it, ignoring case, and nothing else', () => {
    expect(renamedFolder('Customers', 'customers', 'Clients')).toBe('Clients')
    expect(renamedFolder('CUSTOMERS/Acme', 'Customers', 'Clients')).toBe('Clients/Acme')
    expect(renamedFolder('Customers/Acme', 'Customers/acme', 'Customers/Acme Corp')).toBe('Customers/Acme Corp')
    expect(renamedFolder('Customers Two', 'Customers', 'Clients')).toBeNull()
    expect(renamedFolder('Customers', 'Customers/Acme', 'X')).toBeNull()
    expect(renamedFolder('Other/Customers', 'Customers', 'X')).toBeNull()
  })

  it('compares folders without case', () => {
    expect(folderKey('Customers/ACME')).toBe(folderKey('customers/acme'))
  })
})
