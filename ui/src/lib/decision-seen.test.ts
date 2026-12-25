import { afterEach, describe, expect, it, vi } from 'vitest'
import { noticeUrl } from '../../sw/notification'
import { decisionTag, openedTag } from './decision-link'
import { reconcileDecisions, reportSeen } from './decision-seen'

const post = vi.hoisted(() => vi.fn())
vi.mock('@/api', () => ({ apiPostEmpty: post }))
vi.mock('@/lib/device', () => ({ deviceId: () => 'this-device' }))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('opening a decision notification', () => {
  it('only accepts local hash links and distinguishes test taps and ordinary visits', async () => {
    const tag = await decisionTag('permission:abc')
    expect(noticeUrl(`/#requests/${tag}`)).toEqual(`/#requests/${tag}`)
    expect(noticeUrl('/#agents/abc')).toEqual('/#agents/abc')
    expect(noticeUrl('//example.com')).toEqual('/')
    expect(noticeUrl('/\\example.com')).toEqual('/')
    const route = { section: 'requests', id: tag, detail: null, sub: null } as const
    expect(openedTag(route)).toEqual(tag)
    expect(openedTag({ ...route, id: 'decision-wrong' })).toBeNull()
    const test = `test-${crypto.randomUUID()}`
    const settings = { ...route, section: 'settings', id: 'notifications' } as const
    expect(openedTag(settings)).toBeNull()
    expect(openedTag({ ...settings, detail: test })).toEqual(test)
  })

  it('reports one view per group, then attributes an explicit open to this device', async () => {
    const tag = await decisionTag('questions:g1')
    await Promise.all([reportSeen(tag), reportSeen(tag)])
    await reportSeen(tag, true)
    expect(post.mock.calls).toEqual([
      ['/notifications/requests/seen', { tag }],
      ['/notifications/requests/seen', { tag, opened: true, device_id: 'this-device' }],
    ])
  })

  it('clears only stale decision pushes after a fresh successful check', async () => {
    const stale = { tag: await decisionTag('permission:stale'), close: vi.fn() }
    const waiting = { tag: await decisionTag('permission:pending'), close: vi.fn() }
    const live = { tag: 'ea-call', close: vi.fn() }
    const getNotifications = vi.fn().mockResolvedValue([stale, waiting, live])
    vi.stubGlobal('navigator', { serviceWorker: { getRegistration: vi.fn().mockResolvedValue({ getNotifications }) } })
    await reconcileDecisions(async () => Promise.resolve(null))
    expect(stale.close).not.toHaveBeenCalled()
    await reconcileDecisions(async () => Promise.resolve(new Set([waiting.tag])))
    expect(stale.close).toHaveBeenCalledOnce()
    expect(waiting.close).not.toHaveBeenCalled()
    expect(live.close).not.toHaveBeenCalled()
  })
})
