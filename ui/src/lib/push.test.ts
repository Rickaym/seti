import { afterEach, describe, expect, it, vi } from 'vitest'
import { enablePush, inspectPush, pushBlocker } from './push'

const apiPut = vi.hoisted(() => vi.fn())
vi.mock('@/api', () => ({ apiPut }))
vi.mock('@/lib/device', () => ({ deviceId: () => 'desktop' }))
vi.mock('@/lib/passkeys', () => ({ withStepUp: (send: () => unknown) => send() }))

function browser() {
  const local = {
    endpoint: 'https://push.example/device',
    expirationTime: null as number | null,
    options: { applicationServerKey: Uint8Array.of(1).buffer },
    unsubscribe: vi.fn().mockResolvedValue(true),
    toJSON: () => ({ keys: { auth: 'auth', p256dh: 'public' } }),
  }
  const manager = {
    getSubscription: vi.fn().mockResolvedValue(local),
    subscribe: vi.fn().mockResolvedValue(local),
  }
  const registration = { pushManager: manager }
  const notification = { permission: 'granted', requestPermission: vi.fn().mockResolvedValue('granted') }
  vi.stubGlobal('Notification', notification)
  vi.stubGlobal('window', { Notification: notification, PushManager: manager })
  vi.stubGlobal('navigator', {
    userAgent: 'test',
    serviceWorker: {
      getRegistration: vi.fn().mockResolvedValue(registration),
      ready: Promise.resolve(registration),
    },
  })
  return { local, manager, notification }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('device push health', () => {
  it('distinguishes browser permission from a matching registration without prompting', async () => {
    const { notification, local, manager } = browser()
    notification.permission = 'denied'
    expect(pushBlocker()).toBe('denied')
    expect(await inspectPush('AQ', '65c51f39012f23a72c48f0455dd52cee340784f60db778d07e1076f34a34964f')).toBe('active')
    expect(await inspectPush('AQ', 'different')).toBe('changed endpoint')
    expect(await inspectPush('Ag')).toBe('changed key')
    local.expirationTime = Date.now() - 1
    expect(await inspectPush('AQ')).toBe('expired')
    manager.getSubscription.mockResolvedValueOnce(null)
    expect(await inspectPush('AQ')).toBe('missing')
    manager.getSubscription.mockRejectedValueOnce(new Error('offline'))
    expect(await inspectPush('AQ')).toBe('unavailable')
    expect(notification.requestPermission).not.toHaveBeenCalled()
    expect(manager.subscribe).not.toHaveBeenCalled()
    expect(local.unsubscribe).not.toHaveBeenCalled()
    expect(apiPut).not.toHaveBeenCalled()
  })

  it('repairs a changed endpoint by saving the valid local subscription', async () => {
    const { local, manager, notification } = browser()
    await enablePush('AQ')
    expect(notification.requestPermission).not.toHaveBeenCalled()
    expect(local.unsubscribe).not.toHaveBeenCalled()
    expect(manager.subscribe).not.toHaveBeenCalled()
    expect(apiPut).toHaveBeenCalledWith(
      '/notifications/devices/desktop',
      expect.objectContaining({
        subscription: { endpoint: local.endpoint, keys: local.toJSON().keys },
      }),
    )
  })

  it('renews expired subscriptions and those signed for a different server', async () => {
    const { local, manager } = browser()
    await enablePush('Ag')
    local.expirationTime = Date.now() - 1
    await enablePush('AQ')
    expect(local.unsubscribe).toHaveBeenCalledTimes(2)
    expect(manager.subscribe).toHaveBeenCalledTimes(2)
  })
})
