import { describe, expect, it } from 'vitest'
import { csvRows, threadMessages } from './messages.js'

const HEADER = 'MsgID,UserID,UserName,RealName,Channel,ThreadTs,Text,Time,Permalink,Reactions,BotName,FileCount,Cursor'

describe('csvRows', () => {
  it('keeps commas, doubled quotes and line breaks inside quoted fields', () => {
    expect(csvRows('a,"b, ""c""\nd",e\r\nf,,g\n')).toEqual([
      ['a', 'b, "c"\nd', 'e'],
      ['f', '', 'g'],
    ])
  })

  it('keeps a last row with no line break after it', () => {
    expect(csvRows('a,b\nc,d')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
  })
})

describe('threadMessages', () => {
  it("reads each message's id, author, time and text by the header's column names", () => {
    const answer = [
      HEADER,
      '1700000000.000100,U0123ABCD,jane,Jane Doe,C0123ABCDEF,1700000000.000100,"Deploy is stuck, can you look?",2023-11-14T22:13:20Z,,,,0,',
      '1700000050.000200,U0456EFGH,ops-bot,,C0123ABCDEF,1700000000.000100,on it,,,,,0,',
      'not-a-ts,U0123ABCD,jane,Jane Doe,C0123ABCDEF,,ignored,,,,,0,',
    ].join('\n')
    expect(threadMessages(answer)).toEqual([
      {
        ts: '1700000000.000100',
        author: 'Jane Doe',
        at: '2023-11-14T22:13:20.000Z',
        text: 'Deploy is stuck, can you look?',
      },
      { ts: '1700000050.000200', author: 'ops-bot', at: '2023-11-14T22:14:10.000Z', text: 'on it' },
    ])
  })

  it('gives no messages for an answer in another shape', () => {
    expect(threadMessages('channel_not_found')).toEqual([])
    expect(threadMessages('{"messages":[]}')).toEqual([])
  })
})
