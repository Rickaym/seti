import { describe, expect, it } from 'vitest'
import { badAddress, mailboxes, recipients, type RecipientInput } from './addresses.js'

const answered = {
  from: 'Ada Example <ada@example.org>',
  replyTo: '',
  to: 'Owner Person <owner@example.com>, Bo Example <bo@example.net>',
  cc: 'Cy Example <cy@example.net>, owner.alias@example.com',
}

const base: RecipientInput = {
  answered,
  ownMessage: false,
  own: ['owner@example.com', 'owner.alias@example.com'],
  replyAll: false,
  explicitOnly: false,
  to: [],
  cc: [],
  bcc: [],
}

const addresses = (input: RecipientInput) => {
  const out = recipients(input)
  return {
    to: out.to.map((one) => one.address),
    cc: out.cc.map((one) => one.address),
    bcc: out.bcc.map((one) => one.address),
  }
}

describe('recipients', () => {
  it('replies to the sender alone by default', () => {
    expect(addresses(base)).toEqual({ to: ['ada@example.org'], cc: [], bcc: [] })
  })

  it('prefers Reply-To over From', () => {
    const input = { ...base, answered: { ...answered, replyTo: 'List <list@example.org>' } }
    expect(addresses(input).to).toEqual(['list@example.org'])
  })

  it('copies the other recipients on reply-all, less every address of the user', () => {
    expect(addresses({ ...base, replyAll: true })).toEqual({
      to: ['ada@example.org'],
      cc: ['bo@example.net', 'cy@example.net'],
      bcc: [],
    })
  })

  it('compares addresses without case and drops repeats', () => {
    const input = {
      ...base,
      replyAll: true,
      own: ['owner@example.com'],
      answered: { ...answered, to: 'OWNER@Example.com, ADA@example.org, bo@example.net', cc: 'Bo@Example.net' },
    }
    expect(addresses(input)).toEqual({ to: ['ada@example.org'], cc: ['bo@example.net'], bcc: [] })
  })

  it('answers the user own message, known by its SENT label, to its recipients', () => {
    const input = { ...base, replyAll: true, ownMessage: true }
    expect(addresses(input)).toEqual({
      to: ['owner@example.com', 'bo@example.net'],
      cc: ['cy@example.net', 'owner.alias@example.com'],
      bcc: [],
    })
  })

  it('does not take a From that names the user for the user own message', () => {
    const input = { ...base, answered: { ...answered, from: 'Owner <owner@example.com>' } }
    expect(addresses(input).to).toEqual(['owner@example.com'])
  })

  it('lets the call replace To and Cc, and adds its Bcc', () => {
    const input = {
      ...base,
      replyAll: true,
      to: ['dee@example.net'],
      cc: ['eve@example.net'],
      bcc: ['fay@example.net'],
    }
    expect(addresses(input)).toEqual({ to: ['dee@example.net'], cc: ['eve@example.net'], bcc: ['fay@example.net'] })
  })

  it('keeps the defaults for an empty list, which the connector cannot tell from none', () => {
    expect(addresses({ ...base, replyAll: true, to: [], cc: [] }).cc).toEqual(['bo@example.net', 'cy@example.net'])
  })

  it('drops from Cc and Bcc whoever is already in To', () => {
    const input = { ...base, cc: ['ADA@example.org', 'eve@example.net'], bcc: ['eve@example.net', 'fay@example.net'] }
    expect(addresses(input)).toEqual({ to: ['ada@example.org'], cc: ['eve@example.net'], bcc: ['fay@example.net'] })
  })

  it('sends a send_message only to its own lists', () => {
    const input = { ...base, explicitOnly: true, replyAll: true, to: ['dee@example.net'] }
    expect(addresses(input)).toEqual({ to: ['dee@example.net'], cc: [], bcc: [] })
  })
})

describe('badAddress', () => {
  it('takes exactly one plain address per entry', () => {
    expect(badAddress(['dee@example.net', ' eve@example.org '])).toBe(false)
  })

  it.each([
    ['not an address'],
    ['dee@example.net, eve@example.net'],
    ['Dee <dee@example.org>'],
    ['"dee@example.org" <x@example.net>'],
    ['dee@example.net (comment)'],
    ['group: dee@example.net;'],
    ['dee@example.net\r\nBcc: x@example.net'],
    ['dee@example.net\n'],
    ['d\u0000ee@example.net'],
    ['d\u00e9e@example.net'],
  ])('refuses %j before any change to it', (entry) => {
    expect(badAddress([entry])).toBe(true)
  })
})

describe('mailboxes', () => {
  it('parses the raw header first and decodes encoded words in names only', () => {
    expect(mailboxes('=?UTF-8?B?w4dhxJ9sYXIsIMWeaW3Fn2Vr?= <cs@example.org>, bo@example.net')).toEqual([
      { name: '\u00c7a\u011flar, \u015eim\u015fek', address: 'cs@example.org' },
      { name: '', address: 'bo@example.net' },
    ])
  })

  it('keeps Turkish names that came quoted', () => {
    expect(mailboxes('"\u00c7a\u011flar \u015eim\u015fek" <cs@example.org>')).toEqual([
      { name: '\u00c7a\u011flar \u015eim\u015fek', address: 'cs@example.org' },
    ])
  })

  it('skips entries that are not addresses and unfolds folded headers', () => {
    expect(mailboxes('Undisclosed recipients:;, Bo\r\n <bo@example.net>')).toEqual([
      { name: 'Bo', address: 'bo@example.net' },
    ])
  })
})
