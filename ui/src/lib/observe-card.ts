const focused = () => document.visibilityState === 'visible' && document.hasFocus()

/** Re-observe after focus returns, even if the card hasn't moved since the user switched tabs. */
export function observeCard(el: Element, seen: () => void): () => void {
  let stopped = false
  const observer = new IntersectionObserver(
    (entries) => {
      const last = entries.at(-1)
      if (!stopped && focused() && last?.isIntersecting === true && last.intersectionRatio >= 0.5) {
        stop()
        seen()
      }
    },
    { threshold: 0.5 },
  )
  const watch = () => {
    observer.disconnect()
    if (focused()) {
      observer.observe(el)
    }
  }
  function stop() {
    stopped = true
    observer.disconnect()
    document.removeEventListener('visibilitychange', watch)
    window.removeEventListener('focus', watch)
    window.removeEventListener('blur', watch)
  }
  document.addEventListener('visibilitychange', watch)
  window.addEventListener('focus', watch)
  window.addEventListener('blur', watch)
  watch()
  return stop
}
