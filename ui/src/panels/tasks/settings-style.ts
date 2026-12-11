/** How the agent settings draw in each layout; the classic strings are the settings as they were. */
export interface SettingsStyle {
  tabsVariant: 'default' | 'line'
  /** Wraps the tab row in Calm, which gives the segmented control its own padded band. */
  tabsBand: string | null
  tabsList: string
  tabsTrigger: string
  panel: string
  popover: string
  sheet: string
  sheetHead: string
  sheetTitle: string
  footer: (phone: boolean) => string
}

const CLASSIC: SettingsStyle = {
  tabsVariant: 'line',
  tabsBand: null,
  tabsList:
    'w-full shrink-0 justify-start gap-0 border-b border-border px-1 group-data-horizontal/tabs:h-9 pointer-coarse:group-data-horizontal/tabs:h-auto',
  tabsTrigger: "flex-none px-2 max-md:flex-1 pointer-coarse:min-h-11 [&_svg:not([class*='size-'])]:size-3.5",
  panel: 'min-h-56 overflow-y-auto overscroll-contain px-3 py-3 max-md:min-h-72 max-md:px-4',
  popover: 'max-h-(--radix-popover-content-available-height) w-[26rem] gap-0 overflow-hidden p-0',
  sheet: 'max-h-[calc(var(--app-height,100dvh)-env(safe-area-inset-top)-1.5rem)] gap-0',
  sheetHead: 'flex shrink-0 items-center justify-between gap-2 border-b border-border py-1 pr-1 pl-4',
  sheetTitle: 'min-w-0 truncate text-sm font-semibold',
  footer: (phone) => `shrink-0 border-t border-border ${phone ? 'px-4' : 'px-3'} py-2.5`,
}

const CALM: SettingsStyle = {
  tabsVariant: 'default',
  tabsBand: 'block shrink-0 border-b border-border px-3.5 pt-3.5 pb-2.5 max-md:px-4',
  tabsList:
    'w-full gap-0.5 rounded-[11px] bg-accent group-data-horizontal/tabs:h-9 pointer-coarse:group-data-horizontal/tabs:h-auto',
  tabsTrigger:
    "h-[30px] rounded-[8px] px-2.5 text-[13px] text-muted-foreground pointer-coarse:min-h-11 data-active:bg-popover data-active:shadow-sm dark:data-active:border-transparent dark:data-active:bg-popover [&_svg:not([class*='size-'])]:size-3.5",
  panel: 'min-h-56 overflow-y-auto overscroll-contain max-md:min-h-72',
  popover:
    'max-h-(--radix-popover-content-available-height) w-[28.75rem] gap-0 overflow-hidden rounded-[14px] p-0 shadow-lg ring-input',
  sheet: 'max-h-[calc(var(--app-height,100dvh)-env(safe-area-inset-top)-1.5rem)] gap-0 rounded-t-[22px] border-input',
  sheetHead: 'flex shrink-0 items-center justify-between gap-2 pt-1 pr-2 pl-4',
  sheetTitle: 'min-w-0 truncate text-lg font-semibold',
  footer: () => 'shrink-0 border-t border-border bg-sidebar px-4 pt-3 pb-3.5',
}

export const settingsStyle = (calm: boolean): SettingsStyle => (calm ? CALM : CLASSIC)
