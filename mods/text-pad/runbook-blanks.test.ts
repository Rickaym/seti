import { describe, expect, it } from 'vitest'
import { commandParts, fillPlaceholders, placeholders } from './runbook-blanks.js'

describe('placeholders', () => {
  it('finds <name> and {{name}} blanks, each name once, in order', () => {
    expect(placeholders('oc logs <pod> -n {{ namespace }} --since=<since> -c <pod>')).toEqual([
      'pod',
      'namespace',
      'since',
    ])
  })

  it.each([
    ['dotted and dashed names', 'helm upgrade <release.name> --set image=<image-tag>', ['release.name', 'image-tag']],
    ['a blank inside quotes', `curl -d '{"user":"<user>"}' <url>`, ['user', 'url']],
    ['a blank glued to text', 'ssh admin@<host>:<port>', ['host', 'port']],
    ['a typo shows as its own blank', 'oc get pods -n <name> -l app=<namez>', ['name', 'namez']],
  ])('counts %s', (_, command, names) => {
    expect(placeholders(command)).toEqual(names)
  })

  it.each([
    ['input redirection', 'sort < file.txt > out.txt'],
    ['a heredoc', 'cat <<EOF>notes.txt'],
    ['a here-string', 'grep x <<<"$value"'],
    ['process substitution', 'diff <(ls a) <(ls b)'],
    ['shell variables', 'echo ${HOME} ${name} $name'],
    ['GitHub Actions expressions', 'echo ${{ secrets.TOKEN }}'],
    ['single braces', 'echo {name} {namez}'],
    ['brace expansion', 'cp file.{txt,bak} && mkdir -p {a,b}/c'],
    ['awk braces', `awk '{print $1}' log.txt`],
    ['jq filters', `jq '{name: .name, tags}' in.json`],
    ['JSON', `curl -d '{"a":{"b":1}}' https://example.test`],
    ['go templates', `oc get pods -o go-template='{{range .items}}{{.metadata.name}}{{end}}'`],
    ['find placeholders', 'find . -name "*.log" -exec rm {} +'],
    ['names that do not start with a letter', 'echo <1st> <_x> {{ .Values.x }}'],
    ['escaped blanks', String.raw`grep -r '\<title>' . && echo \{{name}}`],
  ])('leaves %s alone', (_, command) => {
    expect(placeholders(command)).toEqual([])
  })
})

describe('commandParts', () => {
  it('splits text and blanks as typed, and an escaped blank pastes without its backslash', () => {
    expect(commandParts(String.raw`echo \<b> <word> {{n}}!`)).toEqual([
      { text: String.raw`echo \<b> `, pastes: 'echo <b> ', blank: null },
      { text: '<word>', pastes: '<word>', blank: 'word' },
      { text: ' ', pastes: ' ', blank: null },
      { text: '{{n}}', pastes: '{{n}}', blank: 'n' },
      { text: '!', pastes: '!', blank: null },
    ])
  })
})

describe('fillPlaceholders', () => {
  it('fills the blanks that have a value and keeps the rest', () => {
    const command = 'oc rsh -n <namespace> {{pod}} -- <cmd>'
    expect(fillPlaceholders(command, { namespace: 'shop', pod: 'web-1', cmd: '' })).toBe(
      'oc rsh -n shop web-1 -- <cmd>',
    )
  })

  it('pastes an escaped blank without its backslash, and leaves other backslashes', () => {
    expect(fillPlaceholders(String.raw`grep '\<title>' \{{x}} a\ b`, {})).toBe(String.raw`grep '<title>' {{x}} a\ b`)
    expect(fillPlaceholders(String.raw`grep '\<word\>' f`, {})).toBe(String.raw`grep '\<word\>' f`)
  })
})
