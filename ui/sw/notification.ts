/** A click may open a new window. Accept only local Seti hash routes. */
export function noticeUrl(url: unknown): string {
  return typeof url === 'string' && url.startsWith('/#') ? url : '/'
}
