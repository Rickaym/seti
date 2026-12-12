/** How the agent settings draw: a segmented tab row on its own band, a rounded popover or sheet. */
export const SETTINGS_STYLE = {
  tabsBand: 'block shrink-0 border-b border-border px-3.5 pt-3.5 pb-2.5 max-md:px-4',
  tabsList:
    'w-full gap-0.5 rounded-[11px] bg-accent group-data-horizontal/tabs:h-9 pointer-coarse:group-data-horizontal/tabs:h-auto',
  tabsTrigger:
    "h-[30px] rounded-[8px] px-2.5 text-ui text-muted-foreground pointer-coarse:min-h-11 data-active:bg-popover data-active:shadow-sm dark:data-active:border-transparent dark:data-active:bg-popover [&_svg:not([class*='size-'])]:size-3.5",
  panel: 'min-h-56 overflow-y-auto overscroll-contain max-md:min-h-72',
  popover:
    'max-h-(--radix-popover-content-available-height) w-[28.75rem] gap-0 overflow-hidden rounded-[14px] p-0 shadow-lg ring-input',
  sheet: 'max-h-[calc(var(--app-height,100dvh)-env(safe-area-inset-top)-1.5rem)] gap-0 rounded-t-[22px] border-input',
  sheetHead: 'flex shrink-0 items-center justify-between gap-2 pt-1 pr-2 pl-4',
  sheetTitle: 'min-w-0 truncate text-lg font-semibold',
  footer: 'shrink-0 border-t border-border bg-sidebar px-4 pt-3 pb-3.5',
}
