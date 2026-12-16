import { seedIdleAgent } from './support/agent-chrome.js'
import { openProcesses } from './support/calm-panel.js'
import { test } from './support/fixtures.js'
import { expectCalmTabs } from './support/panel-tabs.js'

for (const width of [1280, 1920]) {
  test(`at ${String(width)} px the panel's selected tab is one pill inside its box, and switching moves nothing`, async ({
    page,
  }) => {
    const id = await seedIdleAgent(`Panel tabs at ${String(width)}`)
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/#agents/${id}`)
    await openProcesses(page)
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      await expectCalmTabs(page, async (tab) => tab.click())
    }
  })
}
