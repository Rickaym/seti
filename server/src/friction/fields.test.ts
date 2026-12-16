import { describe, expect, it } from 'vitest'
import { callShape, changedKeys, commandPrefix, errorFields, frictionHost, frictionTool } from './fields.js'

const MARK = 'canary7f3a'

describe('error fields', () => {
  it('keeps an issue code, the argument path the call used and the limit, never the message', () => {
    const shape = callShape({ paths: ['a'], note: MARK })
    const text = `MCP error -32602: Invalid arguments for tool send_file: [{"code":"too_big","maximum":10,"path":["paths",3],"message":"${MARK} too big"}]`
    expect(errorFields(text, undefined, shape)).toEqual({ code: 'too_big', path: 'paths.#', limit: 10 })
    const unknownPath = text.replace('"paths",3', `"${MARK}"`)
    expect(errorFields(unknownPath, undefined, shape)).toEqual({ code: 'too_big', limit: 10 })
  })

  it('keeps a JSON-RPC code, a known system code, an HTTP status and the exit code', () => {
    const shape = callShape({})
    expect(errorFields('MCP error -32001: request timed out', undefined, shape)).toEqual({ code: '-32001' })
    expect(errorFields(`ENOENT: no such file '/home/${MARK}'`, 2, shape)).toEqual({ code: 'ENOENT', exit: 2 })
    expect(errorFields(`E${MARK.toUpperCase()}: odd`, undefined, shape)).toEqual({})
    expect(errorFields(`Request failed: HTTP 403 for ${MARK}`, undefined, shape)).toEqual({ http: 403 })
    expect(errorFields('{"code":"made_up_code"}', undefined, shape)).toEqual({})
    const invalid = `<tool_use_error>InputValidationError: Read failed: ${MARK}</tool_use_error>`
    expect(errorFields(invalid, undefined, shape)).toEqual({ code: 'input_validation' })
  })
})

describe('call shapes', () => {
  it('compares arguments by name and hash, and names the ones that changed', () => {
    const before = callShape({ agent: 'x', limit: '6h' })
    const after = callShape({ assistant: 'x', limit: 6 })
    expect(changedKeys(before, after)).toEqual(['agent', 'assistant', 'limit'])
    expect(changedKeys(before, callShape({ limit: '6h', agent: 'x' }))).toEqual([])
    expect(JSON.stringify([...before.keys])).not.toContain('6h')
  })

  it('keeps argument names only as schemas write them, so a value used as a name stays out', () => {
    const shape = callShape({ file_path: 1, [MARK]: 1, 'leak.person@example.org': 1, ghp_canarySECRET7: 1 })
    expect([...shape.keys.keys()]).toEqual(['file_path', '?'])
  })
})

describe('command prefixes', () => {
  it('keeps the program, and the command words of programs that have them, never a value', () => {
    expect(commandPrefix('cd /repo && gh pr merge 812 --squash')).toBe('gh pr merge')
    expect(commandPrefix(`git commit -m "${MARK}"`)).toBe('git commit')
    expect(commandPrefix(`FOO=${MARK} rm -rf /tmp/${MARK}`)).toBe('rm')
    expect(commandPrefix(`echo ${MARK} hello`)).toBe('echo')
    expect(commandPrefix(`curl https://${MARK}.example.com`)).toBe('curl')
    expect(commandPrefix(`./${MARK}.sh`)).toBeNull()
    expect(commandPrefix('pkill -f node')).toBe('pkill')
    expect(commandPrefix(`docker exec ${MARK} sh`)).toBe('docker exec')
    expect(commandPrefix(`podman run ${MARK}`)).toBe('podman run')
    expect(commandPrefix(`make ${MARK}`)).toBe('make')
    expect(commandPrefix(`gh pr ${MARK}`)).toBe('gh pr')
    expect(commandPrefix('python3 -m pytest')).toBe('python3')
  })
})

describe('names', () => {
  it('keeps plain tool names and hosts only', () => {
    expect(frictionTool('mcp__seti__send_file')).toBe('mcp__seti__send_file')
    expect(frictionTool(`odd name ${MARK}`)).toBe('other')
    expect(frictionHost('PyPI.org')).toBe('pypi.org')
    expect(frictionHost(`${MARK}/x?y=1`)).toBeNull()
  })
})
