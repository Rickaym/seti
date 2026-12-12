import { expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { chooseClassic, LAYOUT_KEY } from './calm-layout.js'

/** The frame a page draws: classic, or Calm behind the layout switch. */
export type Layout = 'classic' | 'calm'

const layouts = new WeakMap<BrowserContext, Layout>()

/** Draws the context's pages in the layout: Calm by default, classic through the switch's entry. */
export async function startLayout(context: BrowserContext, layout: Layout): Promise<void> {
  layouts.set(context, layout)
  if (layout === 'classic') {
    await context.addInitScript(chooseClassic, LAYOUT_KEY)
  }
}

/** Whether the page draws the Calm frame. */
export const calmFrame = (page: Page) => layouts.get(page.context()) === 'calm'

/** Another browser for the same user, drawing the same frame as the page. */
export async function otherBrowser(browser: Browser, page: Page): Promise<BrowserContext> {
  const context = await browser.newContext()
  await startLayout(context, layouts.get(page.context()) ?? 'calm')
  return context
}

/** Reaches a part of the frame the classic way or the Calm way, by the context's layout. */
function inFrame(page: Page, classic: () => Locator, calm: () => Locator): Locator {
  return calmFrame(page) ? calm() : classic()
}

interface NameOptions {
  exact?: boolean
}

/** The bar across the top: the app header in classic, the sky bar or the phone's strip in Calm. */
export const appHeader = (page: Page) => page.getByRole('banner')

/** Where the status items sit: the bottom bar in classic; the sidebar's Status section in Calm. */
export const statusBar = (page: Page) =>
  inFrame(
    page,
    () => page.getByRole('contentinfo'),
    () => page.locator('[data-slot="status-section"]'),
  )

/** The status items in Calm wherever they sit: the sky's end and the Status section. */
const calmStatus = (page: Page) => page.locator('[data-slot="sky-status"], [data-slot="status-section"]')

/** One status item by name, such as Update or Disk nearly full: the sky or the Status section. */
export const statusItem = (page: Page, name: string | RegExp, options: NameOptions = {}) =>
  inFrame(
    page,
    () => statusBar(page).getByRole('button', { name, ...options }),
    () => calmStatus(page).getByRole('button', { name, ...options }),
  )

/** The EA call's item and controls: in Calm the sky's item while it shows, else the EA's row. */
export const eaItem = (page: Page) =>
  inFrame(
    page,
    () => statusBar(page).getByRole('group', { name: 'EA', exact: true }),
    () => appHeader(page).getByRole('group', { name: 'EA', exact: true }).or(eaRow(page)).first(),
  )

/** The EA item's element wherever it is mounted, shown or not, for its join state. */
export const eaJoin = (page: Page) => page.getByTestId('ea-item')

/** The count of agents that need the user on the Calm phone: the Agents tab, or Back in one. */
export const agentsTabCount = (page: Page) =>
  page
    .getByRole('navigation', { name: 'Tabs' })
    .getByRole('button', { name: /^Agents/ })
    .or(page.getByRole('button', { name: 'Back to agents' }))
    .locator('[data-section-count]')

/** The words the Calm phone strip shows, which should be none: it is the band alone. */
export const stripText = async (page: Page) =>
  appHeader(page).evaluate((node) => (node instanceof HTMLElement ? node.innerText.trim() : ''))

/** The EA's row in the Calm sidebar, with its state and call controls at the end. */
export const eaRow = (page: Page) =>
  page.getByRole('complementary', { name: 'Sidebar' }).locator('[data-slot="ea-row"]')

/** The count of agents that need the user: always at the sky's end in Calm. */
export const needsYouItem = (page: Page) =>
  inFrame(
    page,
    () => statusItem(page, /agents? needs? you$/),
    () => appHeader(page).getByRole('button', { name: /agents? needs? you$/ }),
  )

/** The health items: a group of the classic bar, the health mark and its warnings in Calm. */
export const healthGroup = (page: Page) =>
  inFrame(
    page,
    () => statusBar(page).getByRole('group', { name: 'Health' }),
    () => statusBar(page).getByRole('group', { name: 'Health' }),
  )

/** The phone's one health item that opens the health sheet: the Status section's mark in Calm. */
export const healthButton = (page: Page, name?: string | RegExp) =>
  inFrame(
    page,
    () => statusItem(page, name ?? /^Health:/),
    () => statusBar(page).getByRole('button', { name: name ?? /^Status:/ }),
  )

/** The health mark where a phone finds it: in the Calm More page's Status block, opened first. */
export async function reachHealthButton(page: Page, name?: string | RegExp): Promise<Locator> {
  if (calmFrame(page) && !(await menu(page).isVisible())) {
    await menuButton(page).tap()
  }
  return healthButton(page, name)
}

/** The mark the Calm phone strip shows beside the sky only while something has failed. */
export const failureMark = (page: Page) => appHeader(page).getByRole('button', { name: /^Status:/ })

/** Every health item as a row: the phone health sheet; the Status popover or sheet in Calm. */
export const healthSheet = (page: Page) =>
  inFrame(
    page,
    () => page.getByRole('dialog', { name: 'Health' }),
    () => page.getByRole('dialog', { name: 'Status' }),
  )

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

/**
 * A status item where the user finds it: on the classic bar; in Calm on its Status line or, once
 * the line folded it, in the Status list behind the health mark; on a phone in the More block.
 */
export async function reachStatusItem(page: Page, name: string | RegExp): Promise<Locator> {
  const item = statusItem(page, name)
  if (layouts.get(page.context()) !== 'calm') {
    return item
  }
  const more = menuButton(page)
  await expect(appHeader(page)).toBeVisible()
  if (await more.isVisible()) {
    await more.click()
    return item
  }
  const listed = healthSheet(page).getByRole('button', { name })
  await expect(async () => {
    if ((await statusBar(page).getByRole('button', { name, includeHidden: true }).count()) > 0) {
      return
    }
    await openStatusList(page)
    await expect(listed, 'a health item shows only in the Status list').toBeAttached({ timeout: 1000 })
  }).toPass()
  await foldSettled(page)
  if (await item.isVisible()) {
    return item
  }
  await openStatusList(page)
  return listed
}

async function openStatusList(page: Page): Promise<void> {
  if (!(await healthSheet(page).isVisible())) {
    await healthButton(page).click()
  }
}

/** What a reached status item says beyond its icon: its hover hint, or its row's own lines. */
export async function statusItemHint(page: Page, item: Locator): Promise<Locator> {
  if ((await item.getAttribute('data-slot')) !== 'tooltip-trigger') {
    return item
  }
  await item.hover()
  return page.getByRole('tooltip')
}

/** The sections: the sidebar or phone menu in classic; Calm rows, icon grid, tab bar and More. */
export const sectionNav = (page: Page) =>
  inFrame(
    page,
    () => page.getByRole('navigation', { name: 'Sections' }),
    () =>
      page
        .getByRole('navigation', { name: /^(Sections|Tools|Tabs)$/ })
        .or(page.getByRole('region', { name: 'More', exact: true })),
  )

/** A group of sections such as Work: the labelled rows atop the sidebar and the tab bar in Calm. */
export const sectionGroup = (page: Page, name: string) =>
  inFrame(
    page,
    () => sectionNav(page).getByRole('group', { name }),
    () => page.getByRole('navigation', { name: name === 'Work' ? /^(Sections|Tabs)$/ : 'Tools' }),
  )

/** The button that opens a section: a sidebar row or footer icon in Calm, a tab or a More icon. */
export const sectionButton = (page: Page, name: string, options: NameOptions = {}) =>
  sectionNav(page).getByRole('button', { name, ...options })

/** The desktop sidebar: the icon rail in classic; agents, rows and the icon grid in Calm. */
export const sidebar = (page: Page) =>
  inFrame(
    page,
    () => page.getByRole('complementary', { name: 'Sidebar' }),
    () => page.getByRole('complementary', { name: 'Sidebar' }),
  )

/** A button on the sidebar, such as Pad, Terminal or Group chat: the footer icon grid in Calm. */
export const sidebarButton = (page: Page, name: string, options: NameOptions = {}) =>
  inFrame(
    page,
    () => sidebar(page).getByRole('button', { name, ...options }),
    () =>
      sidebar(page)
        .getByRole('navigation', { name: 'Tools' })
        .getByRole('button', { name, ...options }),
  )

/** The phone's Menu button: the More tab in Calm. */
export const menuButton = (page: Page) =>
  inFrame(
    page,
    () => appHeader(page).getByRole('button', { name: 'Menu' }),
    () => page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: 'More', exact: true }),
  )

/** The phone menu the Menu button opens: the More page in Calm. */
export const menu = (page: Page) =>
  inFrame(
    page,
    () => page.getByRole('dialog', { name: 'SETI' }),
    () => page.getByRole('region', { name: 'More' }),
  )

/** A place in the phone menu, such as Terminal or Group chat: a More tile or row in Calm. */
export const menuItem = (page: Page, name: string, options: NameOptions = {}) =>
  inFrame(
    page,
    () => menu(page).getByRole('button', { name, ...options }),
    () => menu(page).getByRole('button', { name, ...options }),
  )

/** Opens the Calm phone's More page and gives its control by name, such as Search or Group chat. */
export async function fromMore(page: Page, name: string): Promise<Locator> {
  if (!(await menu(page).isVisible())) {
    await menuButton(page).tap()
  }
  const control = menu(page).getByRole('button', { name, exact: true })
  await expect(control).toBeVisible()
  return control
}

/** The settings groups and pages: the sidebar takeover under a Back row in Calm, or More. */
export const settingsNav = (page: Page) =>
  inFrame(
    page,
    () => page.getByRole('main').getByRole('navigation', { name: 'Settings pages' }),
    () => page.getByRole('navigation', { name: 'Settings pages' }),
  )

/** Where the agent rows sit: the page in classic and on the phone, the Calm desktop sidebar. */
export const agentList = (page: Page) =>
  inFrame(
    page,
    () => page.getByRole('main'),
    () => ((page.viewportSize()?.width ?? Infinity) < 768 ? page.getByRole('main') : sidebar(page)),
  )

/** The agent list's heading: atop the page in classic and on the phone, in the Calm sidebar. */
export const agentsHeading = (page: Page) => page.getByRole('heading', { name: 'Agents', level: 1, exact: true })

/** The View group under the Calm settings list on a desktop: Shortcuts and Dark mode. */
export const viewGroup = (page: Page) => sidebar(page).getByRole('group', { name: 'View', exact: true })

/** The button that opens one settings page, such as About or JSON. */
export const settingsPageButton = (page: Page, name: string) => settingsNav(page).getByRole('button', { name })

/** The Needs you group of the agents: in the Calm sidebar, or the Agents tab on the phone. */
export const needsYouList = (page: Page) =>
  inFrame(
    page,
    () => page.getByRole('main').getByRole('region', { name: 'Needs you' }),
    () => agentList(page).getByRole('region', { name: 'Needs you', exact: true }),
  )

/** A list of the Context section, Roles, Context packs or Knowledge: the sidebar takeover in Calm. */
export const contextRegion = (page: Page, name: 'Roles' | 'Context packs' | 'Knowledge') =>
  inFrame(
    page,
    () => page.getByRole('region', { name }),
    () => page.getByRole('region', { name, exact: true }),
  )

/** A section's title: its h1, or the Calm desktop takeover's h2 for Context and Settings. */
export const sectionHeading = (page: Page, name: string) =>
  calmFrame(page) && (page.viewportSize()?.width ?? Infinity) >= 768 && (name === 'Context' || name === 'Settings')
    ? sidebar(page).getByRole('heading', { name, level: 2, exact: true })
    : page.getByRole('main').getByRole('heading', { name, level: 1, exact: true })

/** The agent list's menu: the Agents header's button, or the first Calm group heading's. */
export const listMenuButton = (scope: Page | Locator) =>
  scope
    .getByRole('button', { name: 'More list actions' })
    .or(scope.locator('[data-list-heading]').getByRole('button', { name: 'List actions' }))
    .first()

/** A grid tile's header: the classic compact rows, or the Calm header row at compact density. */
export const tileHeader = (tile: Locator) => tile.getByTestId('agent-header')

/** A grid tile's state: the classic pill, or the Calm state shape whose word only readers get. */
export const tileState = (page: Page, tile: Locator) =>
  inFrame(
    page,
    () => tileHeader(tile).locator('[data-slot="badge"]'),
    () => tileHeader(tile).locator('[data-status-mark]'),
  )

/** Opens a grid tile's agent settings: the tile's cog in classic, More then Settings in Calm. */
export async function openTileSettings(page: Page, tile: Locator): Promise<void> {
  if (calmFrame(page)) {
    await expect(page.getByRole('menu')).toHaveCount(0)
    await tileHeader(tile).getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menu').getByRole('menuitem', { name: 'Settings', exact: true }).click()
  } else {
    await tile.getByRole('button', { name: 'Agent settings' }).click()
  }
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
