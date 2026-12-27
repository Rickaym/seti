import type { Task } from '@seti/shared'
import { sandboxed } from './aws-access.js'
import { tasks } from './db.js'
import { integrationRegistry, runtimePins } from './integration-registry.js'
import type { HostProcess } from './mcp-host-process.js'
import { hostedNames } from './mcp-host.js'
import { provedService } from './mcp-identity.js'
import { taskDeniedServers } from './mcp-selection.js'
import { taskMcpChoices } from './store/mcp.js'

type Pin = Awaited<ReturnType<typeof runtimePins>>[number]

/** Exclude the replaced server from both generated runtime configs. A changed pin
 * must never silently start a different program in place of the chosen driver. */
export async function relayedNames() {
  const pins = await runtimePins()
  return [...new Set([...(await hostedNames()), ...pins.map((p) => p.name)])]
}

export async function runtimeStamp(task: Task) {
  if (!task.sandbox) {
    return {}
  }
  const pins = await runtimePins()
  if (pins.length === 0) {
    return {}
  }
  const choices = await taskMcpChoices.followed(task.id)
  return { integrations: pins.map((p) => [p.name, p.revision, choices[p.name] === true]) }
}

async function granted(id: string, pin: Pin) {
  const task = await tasks.get(id)
  if (task?.archived_at !== null || !(await sandboxed(task))) {
    return false
  }
  if ((await taskMcpChoices.followed(id))[pin.name] !== true || (await taskDeniedServers(id)).includes(pin.name)) {
    return false
  }
  const { drivers } = await integrationRegistry()
  return (
    drivers.some(
      (driver) =>
        driver.native === true &&
        driver.name === pin.name &&
        driver.revision === pin.revision &&
        driver.provider === pin.provider,
    ) && (await provedService(pin.name)) === pin.provider
  )
}

const refuse = () => ({
  isError: true,
  content: [
    { type: 'text' as const, text: 'This integration or its grant changed. Refresh the session before trying again.' },
  ],
})

/** The host relay handles approvals, edits and scrubbing. Never retry a write. */
export async function nativeProcess(id: string, pin: Pin): Promise<HostProcess | null> {
  if (!(await granted(id, pin))) {
    return null
  }
  const gmail = pin.provider === 'gmail'
  const tools = gmail
    ? (await import('./gmail/native.js')).nativeGmailTools
    : (await import('./whatsapp/native.js')).whatsappTools
  let closed = false
  const call: HostProcess['call'] = async (tool, args, signal) => {
    if (!tools.some((t) => t.name === tool) || !(await granted(id, pin)) || signal.aborted || closed) {
      return refuse()
    }
    if (gmail) {
      const { callNativeGmail } = await import('./gmail/native.js')
      if (tool === 'reply') {
        const { noteMailTicket } = await import('./gmail/tickets.js')
        noteMailTicket(id, `mcp__${pin.name}__reply`, args)
      }
      return callNativeGmail(tool, args, pin.name, id)
    }
    const { callWhatsApp } = await import('./whatsapp/native.js')
    return callWhatsApp(tool, args, pin.name)
  }
  return {
    tools,
    call,
    read: async () => Promise.resolve(refuse()),
    close: () => {
      closed = true
    },
  }
}
