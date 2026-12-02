import { describe, expect, it } from 'vitest'
import { draftOf, runbookText, type RunbookEntry } from './runbook-entries.js'
import { commandsInLines, commandsInPad, fillPlaceholders, placeholders } from './runbook-parse.js'

describe('placeholders', () => {
  it('finds <name> and {{name}} blanks, each name once, in order', () => {
    expect(placeholders('oc logs <pod> -n {{ namespace }} --since=<since> -c <pod>')).toEqual([
      'pod',
      'namespace',
      'since',
    ])
  })

  it('leaves go templates, process substitution and redirections alone', () => {
    const command = `oc get pods -o go-template='{{range .items}}{{.metadata.name}}{{end}}' > out.txt; diff <(a) <(b)`
    expect(placeholders(command)).toEqual([])
  })

  it('fills the blanks that have a value and keeps the rest', () => {
    const command = 'oc rsh -n <namespace> {{pod}} -- <cmd>'
    expect(fillPlaceholders(command, { namespace: 'shop', pod: 'web-1', cmd: '' })).toBe(
      'oc rsh -n shop web-1 -- <cmd>',
    )
  })
})

describe('commandsInPad', () => {
  it('reads commands under bullets, prompts and backticks, named by the note line above', () => {
    const pad = [
      'Things to do this week',
      '- call the bank',
      '',
      '# Pods in the shop namespace',
      'oc get pods -n shop',
      'Restart the web deployment:',
      '- `oc rollout restart deploy/web -n shop`',
      '$ kubectl get nodes',
      '',
      'just a note about lunch',
    ].join('\n')
    expect(commandsInPad(pad)).toEqual([
      { title: 'Pods in the shop namespace', tags: [], command: 'oc get pods -n shop' },
      { title: 'Restart the web deployment', tags: [], command: 'oc rollout restart deploy/web -n shop' },
      { title: '', tags: [], command: 'kubectl get nodes' },
    ])
  })

  it('joins lines that end in a backslash and reads every line of a fenced block', () => {
    const pad = ['```', 'oc adm top pods \\', '  -n shop', 'whoami-here --verbose', '```'].join('\n')
    expect(commandsInPad(pad).map((found) => found.command)).toEqual([
      'oc adm top pods \\\n  -n shop',
      'whoami-here --verbose',
    ])
  })

  it('reads back what export writes, titles and tags included', () => {
    const entry: RunbookEntry = {
      id: 'rb_1',
      title: 'Events',
      command: 'oc get events -n <namespace>',
      tags: ['debug', 'shop'],
      secret: false,
      masked: null,
      updatedAt: '2026-12-01T00:00:00.000Z',
    }
    expect(commandsInPad(runbookText([entry, { ...entry, id: 'rb_2', title: '', tags: [] }]))).toEqual([
      { title: 'Events', tags: ['debug', 'shop'], command: 'oc get events -n <namespace>' },
      { title: '', tags: [], command: 'oc get events -n <namespace>' },
    ])
  })
})

describe('commandsInLines', () => {
  it('makes each line an entry, a # line naming the next one', () => {
    const block = ['# Who am I', 'oc whoami', 'make deploy-example', '', '# Projects', 'oc projects']
    expect(commandsInLines(block.join('\r\n'))).toEqual([
      { title: 'Who am I', tags: [], command: 'oc whoami' },
      { title: '', tags: [], command: 'make deploy-example' },
      { title: 'Projects', tags: [], command: 'oc projects' },
    ])
  })
})

describe('draftOf', () => {
  it('cleans the command and tags', () => {
    expect(draftOf({ command: '\r\n oc get pods  \r\n\r\n', title: ' Pods ', tags: '#Prod, pods prod' })).toEqual({
      command: ' oc get pods',
      title: 'Pods',
      tags: ['prod', 'pods'],
    })
  })

  it.each([
    [null, 'Send an entry'],
    [{ command: '   ' }, 'Give the command'],
    [{ command: 'x'.repeat(4001) }, 'at most 4000'],
    [{ command: 'ls', tags: 'a b c d e f g h i' }, 'at most 8 tags'],
    [{ command: 'ls', tags: ['no spaces?'] }, 'at most 8 tags'],
  ])('refuses %j', (value, line) => {
    expect(() => draftOf(value)).toThrow(line)
  })
})
