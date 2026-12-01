/** Every portalled layer shares this z-index, so the one opened last paints over the rest. */
export const Z_PORTAL = 100_060

/** The notification stack paints over dialogs, so a failure raised in one shows. */
export const Z_NOTICES = Z_PORTAL + 1

/** Menus opened from a notification paint over the stack. */
export const Z_NOTICE_MENU = Z_NOTICES + 1
