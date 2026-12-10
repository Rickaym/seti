import { describe, expect, it } from 'vitest'
import { readCliSend } from './cli-send.js'

const read = (lead: number, ...words: string[]) => readCliSend(words, lead)

describe('a sender command line read as a message', () => {
  it('reads a chat CLI send by --to and --message', () => {
    expect(read(2, 'chat-cli', 'send', '--to', '+10000000000', '--message', 'On my way')).toEqual({
      read: true,
      body: { word: 5, flag: '', value: 'On my way' },
      subject: null,
      recipients: [{ role: 'to', value: '+10000000000' }],
      others: [],
    })
  })

  it('reads a chat CLI with a subcommand after the rule and an extra flag it shows', () => {
    expect(read(1, 'chat-cli', 'send', 'text', '--to', 'group-1', '--message', 'Hi', '--quiet')).toMatchObject({
      read: true,
      body: { word: 6, value: 'Hi' },
      others: ['send', 'text', '--quiet'],
    })
  })

  it('reads a mail CLI with joined flags, Cc and a subject', () => {
    const words = ['mail-cli', 'send', '--to=a@example.com', '--cc', 'b@example.com', '--subject=Notes', '--body=See']
    expect(readCliSend(words, 2)).toMatchObject({
      read: true,
      body: { word: 6, flag: '--body=', value: 'See' },
      subject: { word: 5, flag: '--subject=', value: 'Notes' },
      recipients: [
        { role: 'to', value: 'a@example.com' },
        { role: 'cc', value: 'b@example.com' },
      ],
    })
  })

  it('takes -m with a lone positional recipient, as signal-style CLIs write it', () => {
    expect(read(2, 'sig-cli', 'send', '-m', 'Hi', '+10000000001')).toMatchObject({
      read: true,
      body: { word: 3, value: 'Hi' },
      recipients: [{ role: 'to', value: '+10000000001' }],
    })
  })

  it('takes a lone positional message when a flag names the recipient', () => {
    expect(read(2, 'chat-cli', 'send', '--chat', 'ops', 'Deploy done')).toMatchObject({
      read: true,
      body: { word: 4, flag: '', value: 'Deploy done' },
    })
  })

  it.each([
    [
      'a message in a file',
      ['chat-cli', 'send', '--to', 'ops', '--body-file', 'note.txt'],
      'the message is in a file, which Seti does not open',
    ],
    [
      'two messages',
      ['chat-cli', 'send', '--to', 'ops', '-m', 'a', '--text', 'b'],
      'it sets the message more than once',
    ],
    ['no recipient', ['chat-cli', 'send', '--message', 'Hi'], 'no argument names who receives it'],
    ['no message', ['chat-cli', 'send', '--to', 'ops'], 'no argument holds the message'],
    ['an empty message', ['chat-cli', 'send', '--to', 'ops', '--message', ' '], 'the message is empty'],
    ['a flag with no value', ['chat-cli', 'send', '--to', 'ops', '--message'], '--message has no value'],
    [
      'an unknown flag that may take the next word',
      ['chat-cli', 'send', '--account', 'me', '--to', 'ops', 'Hi'],
      'no argument holds the message',
    ],
    ['two positional words', ['chat-cli', 'send', 'ops', 'Hi'], 'no argument holds the message'],
  ])('does not read %s', (_what, words, why) => {
    expect(readCliSend(words, 2)).toEqual({ read: false, why })
  })
})
