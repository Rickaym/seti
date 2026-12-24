import { describe, expect, it } from 'vitest'
import {
  attribution,
  badAddress,
  inReplyTo,
  recipients,
  references,
  replySubject,
  sentAt,
  type RecipientInput,
} from './compose-headers.js'

describe('replySubject', () => {
  it.each([
    ['Quarterly plan', 'Re: Quarterly plan'],
    ['Re: Quarterly plan', 'Re: Quarterly plan'],
    ['RE: Quarterly plan', 'RE: Quarterly plan'],
    ['re:Quarterly plan', 're:Quarterly plan'],
    ['Re[2]: Quarterly plan', 'Re[2]: Quarterly plan'],
    ['Fwd: Quarterly plan', 'Re: Fwd: Quarterly plan'],
    ['[EXTERNAL]Re: Quarterly plan', 'Re: [EXTERNAL]Re: Quarterly plan'],
    ['YNT: \u00c7eyrek plan\u0131', 'YNT: \u00c7eyrek plan\u0131'],
    ['\u015eirket g\u00fcndemi \u0130\u011f\u00fc', 'Re: \u015eirket g\u00fcndemi \u0130\u011f\u00fc'],
    ['', 'Re:'],
  ])('answers %j with %j', (answered, expected) => {
    expect(replySubject(answered)).toBe(expected)
  })

  it('can never carry a line break into the header', () => {
    expect(replySubject('Plan\r\nBcc: someone@example.net')).toBe('Re: Plan Bcc: someone@example.net')
  })
})

describe('threading ids', () => {
  const id = (n: number) => `<id${String(n)}@mail.example.org>`

  it('answers the Message-ID and appends it to the References', () => {
    const answered = { messageId: id(3), references: `${id(1)} ${id(2)}`, inReplyTo: id(2) }
    expect(inReplyTo(answered.messageId)).toBe(id(3))
    expect(references(answered)).toEqual([id(1), id(2), id(3)])
  })

  it('falls back to In-Reply-To when there are no References', () => {
    expect(references({ messageId: id(2), references: null, inReplyTo: id(1) })).toEqual([id(1), id(2)])
  })

  it('starts a chain with the Message-ID alone', () => {
    expect(references({ messageId: id(1), references: null, inReplyTo: null })).toEqual([id(1)])
  })

  it('keeps the first id and the latest twenty of a long chain', () => {
    const chain = Array.from({ length: 40 }, (_, n) => id(n)).join('\r\n ')
    const out = references({ messageId: id(40), references: chain, inReplyTo: null })
    expect(out).toHaveLength(21)
    expect(out[0]).toBe(id(0))
    expect(out.slice(1)).toEqual(Array.from({ length: 20 }, (_, n) => id(n + 21)))
  })

  it('drops repeats and anything that is not a bracketed id', () => {
    const out = references({
      messageId: id(2),
      references: `${id(1)} junk ${id(1)} <bad id> ${id(2)}`,
      inReplyTo: null,
    })
    expect(out).toEqual([id(1), id(2)])
  })

  it('has no In-Reply-To when the answered message has no usable Message-ID', () => {
    expect(inReplyTo(null)).toBeNull()
    expect(inReplyTo('no-brackets@example.org')).toBeNull()
    expect(inReplyTo('<a\r\nb@example.org>')).toBeNull()
  })
})

const answered = {
  from: 'Ada Example <ada@example.org>',
  replyTo: '',
  to: 'Owner Person <owner@example.com>, Bo Example <bo@example.net>',
  cc: 'Cy Example <cy@example.net>, owner.alias@example.com',
}

const base: RecipientInput = {
  answered,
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

  it('answers the user own message to its recipients', () => {
    const input = { ...base, replyAll: true, answered: { ...answered, from: 'Owner <owner.alias@example.com>' } }
    expect(addresses(input)).toEqual({
      to: ['owner@example.com', 'bo@example.net'],
      cc: ['cy@example.net', 'owner.alias@example.com'],
      bcc: [],
    })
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

  it('finds entries that are not one plain address, line breaks included', () => {
    expect(badAddress(['dee@example.net', 'Dee <dee@example.org>'])).toBe(false)
    expect(badAddress(['not an address'])).toBe(true)
    expect(badAddress(['dee@example.net, eve@example.net'])).toBe(true)
    const input = { ...base, to: ['dee@example.net\r\nBcc: x@example.net'] }
    expect(addresses(input).to.every((one) => !/[\r\n]/.test(one))).toBe(true)
  })

  it('keeps display names, Turkish ones included', () => {
    const input = { ...base, answered: { ...answered, from: '"\u00c7a\u011flar \u015eim\u015fek" <cs@example.org>' } }
    expect(recipients(input).to).toEqual([{ name: '\u00c7a\u011flar \u015eim\u015fek', address: 'cs@example.org' }])
  })
})

describe('attribution', () => {
  const at = Date.parse('2026-12-24T13:14:00Z')

  it('writes Gmail quote line in the user zone', () => {
    expect(attribution('Ada Example <ada@example.org>', at, 'Europe/Istanbul')).toBe(
      'On Thu, 24 Dec 2026 at 16:14, Ada Example <ada@example.org> wrote:',
    )
  })

  it('uses the address when there is no name, and UTC for an unknown zone', () => {
    expect(attribution('ada@example.org', at, 'Not/AZone')).toBe(
      'On Thu, 24 Dec 2026 at 13:14, ada@example.org <ada@example.org> wrote:',
    )
  })

  it('reads the Date header, else Gmail time', () => {
    expect(sentAt('Thu, 24 Dec 2026 13:14:00 +0000', 5)).toBe(at)
    expect(sentAt('not a date', 5)).toBe(5)
    expect(attribution('ada@example.org', null, 'UTC')).toBe('ada@example.org <ada@example.org> wrote:')
  })
})
