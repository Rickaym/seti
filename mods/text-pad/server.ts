import { defineMod, type ServerModApi } from '@seti/mod-api'
import { namesText, padNamed, type PadTab } from './pad-index.js'
import { withLine } from './pad-text.js'
import { padList, padRoutes, padText, Refused, TOO_LONG, writePad } from './pads-server.js'
import { runbookServer } from './runbook-server.js'
import manifest from './seti-mod.json' with { type: 'json' }

interface Chosen {
  pad: PadTab
  pads: PadTab[]
  named: boolean
}

/** The pad a command names, or the first pad when it names none. */
async function chosen(api: ServerModApi, name: unknown): Promise<Chosen> {
  const pads = await padList(api)
  const [first] = pads
  if (first === undefined) {
    throw new Error('There is no pad yet')
  }
  if (typeof name !== 'string' || name.trim() === '') {
    return { pad: first, pads, named: false }
  }
  const pad = padNamed(pads, name)
  if (pad === undefined) {
    throw new Error(`No pad is called ${name.trim()}; the pads are ${namesText(pads)}`)
  }
  return { pad, pads, named: true }
}

/** How a command's answer names the pad: plainly while there is one, by name among several. */
function padWords({ pad, pads, named }: Chosen): string {
  if (pads.length === 1) {
    return "The user's pad"
  }
  return `The user's pads are ${namesText(pads)}. ${pad.name}${named ? '' : ', the first,'}`
}

/** Keeps the pads and the runbook in the mod's storage; the EA reads and adds to both. */
export const textPadServer = defineMod({
  manifest,
  server: (api) => {
    padRoutes(api)
    api.registerCommand('read', async ({ args }) => {
      const choice = await chosen(api, args.pad)
      const text = await padText(api, choice.pad.id)
      return { text: text === '' ? `${padWords(choice)} is empty.` : `${padWords(choice)} holds:\n${text}` }
    })
    api.registerCommand('append', async ({ args }) => {
      const line = typeof args.line === 'string' ? args.line.trim() : ''
      if (line === '') {
        throw new Error('Give the line to add')
      }
      const { pad, pads } = await chosen(api, args.pad)
      try {
        await writePad(api, pad.id, withLine(await padText(api, pad.id), line))
      } catch (e) {
        throw e instanceof Refused ? new Error(`${TOO_LONG}, so the line does not fit`) : e
      }
      await api.audit('appended', 'Added a line to a pad', { characters: line.length, pad: pad.id })
      return { text: pads.length === 1 ? 'Added the line to the pad.' : `Added the line to ${pad.name}.` }
    })
    runbookServer(api)
  },
})
