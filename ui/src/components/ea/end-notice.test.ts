import { describe, expect, it } from 'vitest'
import type { CallEnd } from './call-state'
import { endNotice } from './end-notice'

const end = (reason: CallEnd['reason']): CallEnd => ({ reason, at: 1, hidden: true, quality: null })

describe('endNotice', () => {
  it('says when the EA ended the call, and why', () => {
    expect(endNotice(end('bot-idle'))).toEqual({
      title: 'The EA call ended',
      description: 'Nobody spoke for a while, so the EA hung up',
    })
    expect(endNotice(end('server-closed'))?.description).toBe('The EA closed the call')
  })

  it('stays quiet for a hang-up, a closed page, a failure with its own toast, or no call', () => {
    expect(endNotice(end('hang-up'))).toBeNull()
    expect(endNotice(end('page-closed'))).toBeNull()
    expect(endNotice(end('ice-failed'))).toBeNull()
    expect(endNotice(null)).toBeNull()
  })
})
