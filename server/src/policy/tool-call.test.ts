import { askedCall } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { decide } from './evaluate.js'
import { policyCall } from './tool-call.js'
import type { PolicyContext } from './types.js'

const CWD = '/srv/work/agent'

/** Gemini CLI's held calls as its ACP requests send them, through the same projection. */
const gemini = {
  shell: askedCall({ toolCallId: 'run_shell_command__1', kind: 'execute', title: 'touch done.txt', content: [] }),
  write: askedCall({
    toolCallId: 'write_file__2',
    kind: 'edit',
    title: 'Writing to proof.txt',
    content: [{ type: 'diff', path: `${CWD}/proof.txt`, oldText: null, newText: 'PEAR' }],
  }),
}

const ctx = (rules: PolicyContext['rules']): PolicyContext => ({
  mode: 'ask',
  rules,
  cwd: CWD,
  dirs: [CWD],
  home: '/srv/home',
  classifier: false,
})

const rule = (behavior: 'allow' | 'ask' | 'deny', text: string) => ({
  behavior,
  text,
  ref: `test:${text}`,
  anchor: CWD,
})

describe("another runtime's tool names", () => {
  it('take the name of what they do, so rules written for Bash and Edit cover them', () => {
    expect(gemini.shell).not.toBeNull()
    expect(gemini.write).not.toBeNull()
    expect(policyCall(gemini.shell ?? fail()).name).toBe('Bash')
    expect(policyCall(gemini.write ?? fail()).name).toBe('Write')
  })

  it("lets the user's Ask and deny rules hold Gemini's shell calls", () => {
    const call = policyCall(gemini.shell ?? fail())
    expect(decide(call, ctx([rule('ask', 'Bash(touch done.txt)')])).verdict).toBe('ask')
    expect(decide(call, ctx([rule('deny', 'Bash(touch:*)')])).verdict).toBe('deny')
  })

  it('lets an allow rule for edits in the working folder run a Gemini write there', () => {
    const call = policyCall(gemini.write ?? fail())
    expect(decide(call, ctx([rule('allow', 'Edit(/**)')])).verdict).toBe('allow')
  })
})

function fail(): never {
  throw new Error('the call did not project')
}
