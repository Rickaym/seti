import { describe, expect, it } from 'vitest'
import { MAX_LINKS, slackLinksIn } from './links.js'

const LINK = 'https://acme.slack.com/archives/C0123ABCDEF/p1700000000000100'

describe('slackLinksIn', () => {
  it('reads the channel and message of a pasted link, and rebuilds the link from them', () => {
    expect(slackLinksIn(`what does this say? ${LINK}`)).toEqual([
      { channel: 'C0123ABCDEF', ts: '1700000000.000100', thread: null, url: LINK },
    ])
  })

  it("takes the thread a reply's link names, and ignores the cid and trailing punctuation", () => {
    const reply =
      'https://acme.slack.com/archives/C0123ABCDEF/p1700000050000200?thread_ts=1700000000.000100&cid=C0123ABCDEF'
    const [link] = slackLinksIn(`see (${reply}).`)
    expect(link).toEqual({ channel: 'C0123ABCDEF', ts: '1700000050.000200', thread: '1700000000.000100', url: reply })
  })

  it('reads links in angle brackets and Markdown, each message once', () => {
    expect(slackLinksIn(`<${LINK}> and [here](${LINK}) and ${LINK}`)).toHaveLength(1)
  })

  it(`reads at most ${String(MAX_LINKS)} links and leaves the rest`, () => {
    const links = [1, 2, 3, 4].map((n) => `https://acme.slack.com/archives/C0123ABCDEF/p170000000000010${String(n)}`)
    expect(slackLinksIn(links.join(' ')).map((link) => link.ts)).toEqual([
      '1700000000.000101',
      '1700000000.000102',
      '1700000000.000103',
    ])
  })

  it('reads nothing from other hosts, channel links or malformed ids', () => {
    const text = [
      'https://acme.slack.com.evil.example/archives/C0123ABCDEF/p1700000000000100',
      'https://evil.example/archives/C0123ABCDEF/p1700000000000100',
      'https://acme.slack.com/archives/C0123ABCDEF',
      'https://acme.slack.com/archives/x/p1700000000000100',
      'https://acme.slack.com/files/C0123ABCDEF/p1700000000000100',
      'https://acme.slack.com/archives/C0123ABCDEF/p17000000000001',
      `https://acme.slack.com/archives/C${'0'.repeat(30)}/p1700000000000100`,
    ].join(' ')
    expect(slackLinksIn(text)).toEqual([])
  })

  it('drops a thread_ts that is not a Slack timestamp', () => {
    expect(slackLinksIn(`${LINK}?thread_ts=../../x`)[0]?.thread).toBeNull()
  })
})
