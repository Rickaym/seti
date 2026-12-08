import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SOURCES = ['server/src', 'shared/src', 'packages', 'mods']

/** Mods reach Seti only through @seti/mod-api, so they keep their own small helpers. */
const MOD_COPY = 'a mod imports only @seti/mod-api'

interface Home {
  home: string
  /** The export in the home that answers for this name, when it has another name. */
  as?: string
  /** Files that run where the home cannot be imported, each with why. */
  own?: Record<string, string>
}

/** Helpers with one home: a private copy elsewhere drifts from it, as eight copies of unquote did. */
const HOMES: Record<string, Home> = {
  unquote: { home: 'server/src/policy/shell-forms.ts' },
  errorText: {
    home: 'server/src/error-text.ts',
    own: { 'mods/whats-new/mod-context.ts': MOD_COPY },
  },
  isRecord: {
    home: 'shared/src/lenient.ts',
    own: {
      'server/src/reminders/runner.ts': 'a reminder runner imports only its own file',
      'mods/weather/forecast.ts': MOD_COPY,
    },
  },
  READ_TOOLS: { home: 'server/src/read-kinds.ts' },
  EDIT_TOOLS: { home: 'server/src/read-kinds.ts' },
  READ_METHODS: { home: 'server/src/read-kinds.ts' },
  isObject: {
    home: 'shared/src/lenient.ts',
    as: 'isRecord',
    own: {
      'server/src/shared-tool-server.ts': 'the sandbox mounts only this file of Seti',
      'mods/draw/scene.ts': MOD_COPY,
    },
  },
}

function sources(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const rel = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' || entry.name === 'dist' ? [] : sources(rel)
    }
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [rel] : []
  })
}

describe('helpers with one home', () => {
  it('declares each only in its home, so a copy cannot drift from it', () => {
    const files = SOURCES.flatMap(sources)
    const copies = Object.entries(HOMES).flatMap(([name, { home, own = {} }]) => {
      const declared = new RegExp(`(?:const|let|function)\\s+${name}\\b`)
      return files.filter(
        (file) => file !== home && !(file in own) && declared.test(fs.readFileSync(path.join(ROOT, file), 'utf8')),
      )
    })
    expect(copies).toEqual([])
  })

  it('still finds each helper in its home, and each own copy where it is listed', () => {
    for (const [name, { home, as = name, own = {} }] of Object.entries(HOMES)) {
      expect(fs.readFileSync(path.join(ROOT, home), 'utf8')).toMatch(new RegExp(`export const ${as}\\b`))
      for (const file of Object.keys(own)) {
        expect(fs.readFileSync(path.join(ROOT, file), 'utf8')).toMatch(new RegExp(`const ${name}\\b`))
      }
    }
  })
})

/** Test files that send API requests their own way, each with why. */
const OWN_REQUESTS: Record<string, string> = {
  'server/src/routes/ea.test.ts': "it sends the EA's raw SDP bodies to two apps built after its bot starts",
}

/** The path a request call names, when it is written out. */
function pathOf(url: ts.Expression | undefined): string {
  if (url !== undefined && ts.isTemplateExpression(url)) {
    return url.head.text
  }
  return url !== undefined && ts.isStringLiteralLike(url) ? url.text : ''
}

/** True for `x.request('/api...')` on an app, not for node's `http.request`. */
function sendsToApi(node: ts.Node): boolean {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) {
    return false
  }
  const { expression: receiver, name } = node.expression
  const onApp = name.text === 'request' && ts.isIdentifier(receiver) && !/^https?$/.test(receiver.text)
  return onApp && pathOf(node.arguments[0]).startsWith('/api')
}

/** The name a declaration gives a function, if it declares one. */
function functionName(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node)) {
    return node.name?.text
  }
  if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || node.initializer === undefined) {
    return undefined
  }
  const { initializer } = node
  return ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer) ? node.name.text : undefined
}

/** The named functions in a file that send an API request themselves. */
function requestHelpers(file: string): string[] {
  const text = fs.readFileSync(path.join(ROOT, file), 'utf8')
  const found: string[] = []
  const contains = (node: ts.Node): boolean => sendsToApi(node) || (ts.forEachChild(node, contains) ?? false)
  const visit = (node: ts.Node): void => {
    const named = functionName(node)
    if (named !== undefined && contains(node)) {
      found.push(named)
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
  return found
}

describe('requests in server tests', () => {
  it('go through test-api.ts, so no test file builds its own request helper', () => {
    const tests = sources('server/src').filter((file) => file.endsWith('.test.ts') && !(file in OWN_REQUESTS))
    expect(tests.flatMap((file) => requestHelpers(file).map((name) => `${file}: ${name}`))).toEqual([])
  })

  it('still finds a helper of that kind, and each listed file still sends its own', () => {
    for (const file of Object.keys(OWN_REQUESTS)) {
      expect(requestHelpers(file), file).not.toEqual([])
    }
  })
})
