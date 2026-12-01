import type { RuntimeEvent } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { noteSlackUploads, uploadName } from './uploads.js'

const started = (callId: string, tool: string, filename: unknown, server = 'plugin_slack_slack'): RuntimeEvent =>
  ({
    type: 'tool.started',
    call: { callId, kind: 'mcp', name: `mcp__${server}__${tool}`, input: { filename }, mcp: { server, tool } },
  }) as RuntimeEvent

const ended = (callId: string, text: string, status = 'ok'): RuntimeEvent =>
  ({ type: 'tool.ended', callId, status, result: { text, images: 0 } }) as RuntimeEvent

describe('noteSlackUploads', () => {
  it('remembers the name an upload URL call gave its file until the turn ends', () => {
    noteSlackUploads('t1', [
      started('a', 'slack_get_file_upload_url', 'chart.png'),
      ended('a', '{"file_id":"F0123456789"}'),
    ])
    expect(uploadName('t1', 'F0123456789')).toBe('chart.png')
    expect(uploadName('t2', 'F0123456789')).toBeNull()
    noteSlackUploads('t1', [{ type: 'turn.ended' } as RuntimeEvent])
    expect(uploadName('t1', 'F0123456789')).toBeNull()
  })

  it('ignores failed calls, answers with several ids, other tools and other servers', () => {
    noteSlackUploads('t3', [
      started('a', 'slack_get_file_upload_url', 'a.png'),
      ended('a', 'F0123456781', 'error'),
      started('b', 'slack_get_file_upload_url', 'b.png'),
      ended('b', 'F0123456782 F0123456783'),
      started('c', 'slack_read_file', 'c.png'),
      ended('c', 'F0123456784'),
      started('d', 'slack_get_file_upload_url', 'd.png', 'files'),
      ended('d', 'F0123456785'),
    ])
    for (const id of ['F0123456781', 'F0123456782', 'F0123456783', 'F0123456784', 'F0123456785']) {
      expect(uploadName('t3', id)).toBeNull()
    }
  })
})
