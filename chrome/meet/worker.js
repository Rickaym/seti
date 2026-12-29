chrome.action.onClicked.addListener(async (tab) => {
  const url = new URL(tab.url || 'about:blank')
  const { active, panel } = await chrome.storage.session.get(['active', 'panel'])
  if (!active) {
    const ref = { id: tab.id, origin: url.origin, path: url.pathname }
    if (url.origin === 'https://meet.google.com' && /^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(url.pathname)) {
      await chrome.storage.session.set({ meet: ref })
    } else if (
      (url.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(url.hostname)) &&
      url.hash.startsWith('#agents/')
    ) {
      await chrome.storage.session.set({ seti: { ...ref, agent: url.hash.split('/')[1] } })
    }
  }
  if (panel && (await chrome.windows.update(panel, { focused: true }).catch(() => null))) {
    return
  }
  const win = await chrome.windows.create({
    url: chrome.runtime.getURL('panel.html'),
    type: 'popup',
    width: 406,
    height: 720,
  })
  await chrome.storage.session.set({ panel: win.id })
})
chrome.windows.onRemoved.addListener(async (id) => {
  const { panel } = await chrome.storage.session.get('panel')
  if (panel === id) {
    await chrome.storage.session.remove('panel')
  }
})
