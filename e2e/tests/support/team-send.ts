import type { Page } from '@playwright/test'

/** How long the server takes to answer a group chat post, as when it starts agents' turns. */
export const SLOW_POST_MS = 1000

const POSTS = '**/api/team/messages'

/** The server takes the post at once but answers it a second late; resolves with a post counter. */
export async function slowPosts(page: Page): Promise<() => number> {
  let posts = 0
  await page.route(POSTS, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    posts += 1
    const response = await route.fetch()
    await new Promise((resolve) => {
      setTimeout(resolve, SLOW_POST_MS)
    })
    await route.fulfill({ response })
  })
  return () => posts
}

/** The server refuses every post, after a second, with `detail` as the reason. */
export async function refusedPosts(page: Page, detail: string): Promise<void> {
  await page.route(POSTS, async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    await new Promise((resolve) => {
      setTimeout(resolve, SLOW_POST_MS)
    })
    await route.fulfill({ status: 400, json: { error: { title: 'Invalid request', detail } } })
  })
}
