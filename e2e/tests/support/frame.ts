import { expect, type Locator, type Page } from '@playwright/test'

interface NameOptions {
  exact?: boolean
}

/** The bar across the top: the sky bar, or the phone's strip. */
export const appHeader = (page: Page) => page.getByRole('banner')

/** Where the status items sit: the sidebar's Status section, or the phone's More block. */
export const statusBar = (page: Page) => page.locator('[data-slot="status-section"]')

/** The status items wherever they sit: the sky's end and the Status section. */
const calmStatus = (page: Page) => page.locator('[data-slot="sky-status"], [data-slot="status-section"]')

/** One status item by name, such as Update or Disk nearly full: the sky or the Status section. */
export const statusItem = (page: Page, name: string | RegExp, options: NameOptions = {}) =>
  calmStatus(page).getByRole('button', { name, ...options })

/** The EA call's item and controls: the phone strip's mark while it shows, else the EA row. */
export const eaItem = (page: Page) =>
  appHeader(page).getByRole('group', { name: 'EA', exact: true }).or(eaRow(page)).first()

/** The EA item's element wherever it is mounted, shown or not, for its join state. */
export const eaJoin = (page: Page) => page.getByTestId('ea-item')

/** The count of agents that need the user on a phone: the Agents tab, or Back in one. */
export const agentsTabCount = (page: Page) =>
  page
    .getByRole('navigation', { name: 'Tabs' })
    .getByRole('button', { name: /^Agents/ })
    .or(page.getByRole('button', { name: 'Back to agents' }))
    .locator('[data-section-count]')

/** The words the phone strip shows, which should be none: it is the band alone. */
export const stripText = async (page: Page) =>
  appHeader(page).evaluate((node) => (node instanceof HTMLElement ? node.innerText.trim() : ''))

/** The sidebar's one EA row above the icon grid, which is the live chip while the EA is live. */
export const eaRow = (page: Page) =>
  page.getByRole('complementary', { name: 'Sidebar' }).locator('[data-slot="ea-row"]')

/** The count of agents that need the user, at the sky's end. */
export const needsYouItem = (page: Page) => appHeader(page).getByRole('button', { name: /agents? needs? you$/ })

/**
 * The tools' Status button, shown only while something wants a look: the sidebar's tools or its
 * rail, or More's tiles on a phone. Its name says what, such as "2 things to check".
 */
export const statusTool = (page: Page) => page.locator('[data-slot="status-tool"]')

/** The Status button where a phone finds it: among More's tiles, opened first. */
export async function reachStatusTool(page: Page): Promise<Locator> {
  if ((await menuButton(page).isVisible()) && !(await menu(page).isVisible())) {
    await menuButton(page).tap()
  }
  return statusTool(page)
}

/** The mark the phone strip shows beside the sky only while something has failed. */
export const failureMark = (page: Page) => appHeader(page).getByRole('button', { name: /^Status:/ })

/** Every health item as a row: the Status popover, or its sheet on a phone. */
export const healthSheet = (page: Page) => page.getByRole('dialog', { name: 'Status' })

/** Waits two frames, so a Status line's fold has measured what it holds now. */
async function foldSettled(page: Page): Promise<void> {
  await page.evaluate(
    async () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve()
          })
        })
      }),
  )
}

/** Opens the Status list: with the Status tool while it shows, else the palette's Status command. */
export async function openStatus(page: Page): Promise<void> {
  await expect(healthSheet(page).and(page.locator('[data-state="closed"]')), 'the Status list closes').toHaveCount(0)
  if (await healthSheet(page).isVisible()) {
    return
  }
  if (await statusTool(page).isVisible()) {
    await statusTool(page).click()
    await expect(healthSheet(page)).toBeVisible()
    return
  }
  if (await menuButton(page).isVisible()) {
    await (await fromMore(page, 'Search')).tap()
  } else {
    await page.keyboard.press('Control+k')
  }
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill('>Status')
  await palette
    .getByRole('option', { name: /^Status/ })
    .first()
    .click()
  await expect(healthSheet(page)).toBeVisible()
}

/**
 * A status item where the user finds it: Update, mods' items and the plan on the Status line,
 * or More's block on a phone; a health item, or what the line folded, in the Status list.
 */
export async function reachStatusItem(page: Page, name: string | RegExp): Promise<Locator> {
  const item = statusItem(page, name)
  await expect(appHeader(page)).toBeVisible()
  if ((await menuButton(page).isVisible()) && !(await menu(page).isVisible())) {
    await menuButton(page).tap()
  }
  const listed = healthSheet(page).getByRole('button', { name })
  await expect(async () => {
    if ((await statusBar(page).getByRole('button', { name, includeHidden: true }).count()) > 0) {
      return
    }
    await openStatus(page)
    await expect(listed, 'a health item shows only in the Status list').toBeAttached({ timeout: 1000 })
  }).toPass()
  await foldSettled(page)
  if (await item.isVisible()) {
    return item
  }
  await openStatus(page)
  return listed
}

/** What a reached status item says beyond its icon: its hover hint, or its row's own lines. */
export async function statusItemHint(page: Page, item: Locator): Promise<Locator> {
  if ((await item.getAttribute('data-slot')) !== 'tooltip-trigger') {
    return item
  }
  await item.hover()
  return page.getByRole('tooltip')
}

/** The sections: the sidebar rows and icon grid, the tab bar and More. */
export const sectionNav = (page: Page) =>
  page
    .getByRole('navigation', { name: /^(Sections|Tools|Tabs)$/ })
    .or(page.getByRole('region', { name: 'More', exact: true }))

/** A group of sections such as Work: the labelled rows atop the sidebar and the tab bar. */
export const sectionGroup = (page: Page, name: string) =>
  page.getByRole('navigation', { name: name === 'Work' ? /^(Sections|Tabs)$/ : 'Tools' })

/** The button that opens a section: a sidebar row or footer icon, a tab or a More icon. */
export const sectionButton = (page: Page, name: string, options: NameOptions = {}) =>
  sectionNav(page).getByRole('button', { name, ...options })

/** The desktop sidebar: agents, rows and the icon grid. */
export const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })

/** A button on the open sidebar's row of tools, such as Pad, Terminals or Group chat. */
export const sidebarButton = (page: Page, name: string, options: NameOptions = {}) =>
  sidebar(page)
    .getByRole('navigation', { name: 'Tools' })
    .getByRole('button', { name, ...options })

/** The collapsed rail's Tools button; its name adds ", Away on" while Away is on. */
export const railToolsButton = (page: Page) => sidebar(page).locator('[data-slot="rail-tools"]')

/** The menu the rail's Tools button opens beside the rail. */
export const railToolsMenu = (page: Page) => page.getByRole('dialog', { name: 'Tools' })

/** A tool where the desktop keeps it: the open sidebar's row, or the rail's Tools menu, opened. */
export async function reachSidebarTool(page: Page, name: string, options: NameOptions = {}): Promise<Locator> {
  if ((await sidebar(page).getAttribute('data-shape')) !== 'rail') {
    return sidebarButton(page, name, options)
  }
  if (!(await railToolsMenu(page).isVisible())) {
    await railToolsButton(page).click()
  }
  return railToolsMenu(page)
    .getByRole('navigation', { name: 'Tools' })
    .getByRole('button', { name, ...options })
}

/** The phone's More tab. */
export const menuButton = (page: Page) =>
  page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: 'More', exact: true })

/** The phone tab bar's New agent button, which opens the start page. */
export const newAgentButton = (page: Page) =>
  page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: 'New agent', exact: true })

/** The page the More tab opens. */
export const menu = (page: Page) => page.getByRole('region', { name: 'More' })

/** A place on the More page, such as Terminals or Group chat: a tile or a row. */
export const menuItem = (page: Page, name: string, options: NameOptions = {}) =>
  menu(page).getByRole('button', { name, ...options })

/** Opens the phone's More page and gives its control by name, such as Search or Group chat. */
export async function fromMore(page: Page, name: string): Promise<Locator> {
  if (!(await menu(page).isVisible())) {
    await menuButton(page).tap()
  }
  const control = menu(page).getByRole('button', { name, exact: true })
  await expect(control).toBeVisible()
  return control
}

/** The settings groups and pages: the sidebar takeover under a Back row, or More. */
export const settingsNav = (page: Page) => page.getByRole('navigation', { name: 'Settings pages' })

/** Where the agent rows sit: the page on a phone, the sidebar on a desktop. */
export const agentList = (page: Page) =>
  (page.viewportSize()?.width ?? Infinity) < 768 ? page.getByRole('main') : sidebar(page)

/** The agent list's heading atop the phone's Agents page. */
export const agentsHeading = (page: Page) => page.getByRole('heading', { name: 'Agents', level: 1, exact: true })

/** The View group under the settings list on a desktop: Shortcuts and Dark mode. */
export const viewGroup = (page: Page) => sidebar(page).getByRole('group', { name: 'View', exact: true })

/** The button that opens one settings page, such as About or JSON. */
export const settingsPageButton = (page: Page, name: string) => settingsNav(page).getByRole('button', { name })

/** The Needs you group of the agents: in the sidebar, or the Agents tab on the phone. */
export const needsYouList = (page: Page) => agentList(page).getByRole('region', { name: 'Needs you', exact: true })

/** A list of the Context section, Roles, Context packs or Knowledge, in the sidebar takeover. */
export const contextRegion = (page: Page, name: 'Roles' | 'Context packs' | 'Knowledge') =>
  page.getByRole('region', { name, exact: true })

/** A section's title: its h1, or the desktop takeover's h2 for Context and Settings. */
export const sectionHeading = (page: Page, name: string) =>
  (page.viewportSize()?.width ?? Infinity) >= 768 && (name === 'Context' || name === 'Settings')
    ? sidebar(page).getByRole('heading', { name, level: 2, exact: true })
    : page.getByRole('main').getByRole('heading', { name, level: 1, exact: true })

/** The agent list's menu: the phone Agents header's button, or the first group heading's. */
export const listMenuButton = (scope: Page | Locator) =>
  scope
    .getByRole('button', { name: 'More list actions' })
    .or(scope.locator('[data-list-heading]').getByRole('button', { name: 'List actions' }))
    .first()

/** A grid tile's header: the agent header row at compact density. */
export const tileHeader = (tile: Locator) => tile.getByTestId('agent-header')

/** A grid tile's state: the state shape whose word only readers get. */
export const tileState = (tile: Locator) => tileHeader(tile).locator('[data-status-mark]')

/** Opens a grid tile's agent settings from its More menu. */
export async function openTileSettings(page: Page, tile: Locator): Promise<void> {
  await expect(page.getByRole('menu')).toHaveCount(0)
  await tileHeader(tile).getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menu').getByRole('menuitem', { name: 'Settings', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('group', { name: 'Lifecycle' })).toBeVisible()
}

/** Runs a palette command by its title, such as Archived agents or Import sessions. */
export async function runCommand(page: Page, title: string): Promise<void> {
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Search Seti' })
  await palette.getByRole('combobox').fill(`>${title}`)
  await palette.getByRole('option', { name: new RegExp(`^${title}`) }).click()
  await expect(palette).toHaveCount(0)
}
