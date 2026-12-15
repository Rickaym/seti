import type { Page } from '@playwright/test'
import { test } from '../tests/support/fixtures.js'
import { richStatusOn } from '../tests/support/mods.js'
import { setSharing, shareByApi } from '../tests/support/shares.js'
import { weatherOn } from '../tests/support/weather.js'
import { newPage, openContext, shoot, type Device, type Theme } from './capture.js'
import { showHostsAs } from './channel-mocks.js'
import { SHOTS_SERVER_ENV } from './clock.js'
import { eaAsleep, eaListening, eaSpeaking } from './ea-call.js'
import { Encoder } from './encoder.js'
import { seedExtras } from './extras.js'
import { playGraphics } from './play.js'
import * as scenes from './scenes.js'
import { AGENTS, seedAgents, stampShares } from './seed.js'
import { startSources } from './sources.js'
import { drawerTerminal, seedStorefront } from './terminal.js'

/** Each frame of the README: its file name, the device it shows and how to reach it. */
const FRAMES: [name: string, device: Device, scene: (page: Page) => Promise<void>][] = [
  ['agent', 'desktop', scenes.agentDiff],
  ['requests', 'desktop', scenes.requests],
  ['home', 'desktop', scenes.home],
  ['channels', 'desktop', scenes.channels],
  ['phone-agents', 'phone', scenes.phoneList],
  ['phone-request', 'phone', scenes.phoneRequest],
  ['phone-terminal', 'phone', drawerTerminal],
  ['ea-listening', 'desktop', eaListening],
  ['phone-ea-speaking', 'phone', eaSpeaking],
  ['phone-ea-asleep', 'phone', eaAsleep],
]

const THEMES: Theme[] = ['light', 'dark']

test.use({ serverEnv: SHOTS_SERVER_ENV })

/** SETI_SHOTS_ONLY=channels retakes the README frames whose names contain it; play, the Play set. */
const ONLY = process.env.SETI_SHOTS_ONLY ?? ''

test('README screenshots and Play listing graphics', async ({ browser, request, baseURL }) => {
  const base = baseURL ?? ''
  await seedAgents()
  seedStorefront()
  await richStatusOn(request, true)
  await weatherOn(request)
  const sources = await startSources()
  await seedExtras(request, base, sources)
  showHostsAs(sources.replacements())
  await sources.close()
  await setSharing(request, true)
  const shareUrl = await shareByApi(request, AGENTS.guide, 'migration-v2.md')
  await stampShares()

  const encoder = await Encoder.open(browser)
  for (const theme of THEMES) {
    for (const [name, device, scene] of FRAMES.filter(([frame]) => frame.includes(ONLY))) {
      const context = await openContext(browser, base, { device, theme })
      const page = await newPage(context)
      await scene(page)
      await shoot(page, encoder, name, { device, theme })
      await context.close()
    }
    if ('phone-share'.includes(ONLY)) {
      const viewer = await openContext(browser, base, { device: 'phone', theme, signedIn: false })
      const page = await viewer.newPage()
      await page.goto(shareUrl)
      await shoot(page, encoder, 'phone-share', { device: 'phone', theme })
      await viewer.close()
    }
  }
  if (ONLY === '' || ONLY === 'play') {
    await playGraphics(browser, base, encoder)
  }
  await encoder.close()
})
