import { parentPort } from 'node:worker_threads'
import type { PoolMessage } from './quickjs/pool.js'
import { hostView, type HostView } from './sandbox-mounts.js'
import type { ViewRequest } from './sandbox-view.js'

type Message = PoolMessage<HostView>

function perform(request: ViewRequest & { runId: number }): Message {
  try {
    return { type: 'result', runId: request.runId, result: hostView(request.layout) }
  } catch (e) {
    return { type: 'error', runId: request.runId, error: e instanceof Error ? e.message : String(e) }
  }
}

const port = parentPort
if (port !== null) {
  port.on('message', (request: ViewRequest & { runId: number }) => {
    port.postMessage(perform(request))
  })
  port.postMessage({ type: 'ready' } satisfies Message)
}
