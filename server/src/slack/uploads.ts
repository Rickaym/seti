import type { RuntimeEvent, ToolCall } from '@seti/shared'

const UPLOAD_URL = /^slack_get_file_upload_url$/
const FILE_ID = /\bF[A-Z0-9]{8,11}\b/g
/** The most file names a task keeps for a turn; an agent uploads a few at a time. */
const KEPT = 20

/** Per task: upload-URL calls waiting for their answer, and the file names their answers gave. */
const asked = new Map<string, Map<string, string>>()
const named = new Map<string, Map<string, string>>()

/** The file name an upload-URL call of a Slack server gives; null for any other call. */
function askedName(call: ToolCall): string | null {
  const tool = call.mcp === undefined ? '' : (call.mcp.tool.split('__').at(-1) ?? '')
  const input = call.input as { filename?: unknown } | null
  const name = typeof input === 'object' && input !== null ? input.filename : undefined
  const slack = call.mcp !== undefined && /slack/i.test(call.mcp.server)
  return slack && UPLOAD_URL.test(tool) && typeof name === 'string' ? name : null
}

function keep(taskId: string, fileId: string, name: string): void {
  const files = named.get(taskId) ?? new Map<string, string>()
  files.set(fileId, name)
  if (files.size > KEPT) {
    files.delete(files.keys().next().value ?? '')
  }
  named.set(taskId, files)
}

function step(taskId: string, calls: Map<string, string>, event: RuntimeEvent): void {
  if (event.type === 'tool.started') {
    const name = askedName(event.call)
    if (name !== null) {
      calls.set(event.call.callId, name)
    }
  } else if (event.type === 'tool.ended') {
    const name = calls.get(event.callId)
    calls.delete(event.callId)
    const ids = new Set(event.result.text.match(FILE_ID) ?? [])
    const [only] = ids
    if (name !== undefined && event.status === 'ok' && ids.size === 1 && only !== undefined) {
      keep(taskId, only, name)
    }
  } else if (event.type === 'turn.ended') {
    calls.clear()
    named.delete(taskId)
  }
}

/** Notes the name the agent gave each file it asks Slack to upload, until its turn ends. */
export function noteSlackUploads(taskId: string, events: readonly RuntimeEvent[]): void {
  const calls = asked.get(taskId) ?? new Map<string, string>()
  for (const event of events) {
    step(taskId, calls, event)
  }
  if (calls.size === 0) {
    asked.delete(taskId)
  } else {
    asked.set(taskId, calls)
  }
}

/** The name an upload of this turn gave the file; null when Seti saw none. */
export const uploadName = (taskId: string, fileId: string): string | null => named.get(taskId)?.get(fileId) ?? null
