import { api, inTab } from './bridge.js'

const el = (id) => document.getElementById(id)
function icon(node, name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  use.setAttribute('href', `assets/icons.svg#${name}`)
  svg.append(use)
  node.replaceChildren(svg)
}
for (const node of document.querySelectorAll('[data-icon]')) {
  icon(node, node.dataset.icon)
}
document.documentElement.classList.toggle('dark', matchMedia('(prefers-color-scheme: dark)').matches)

function palette(tab) {
  if (location.origin !== tab.origin) {
    return
  }
  const root = document.documentElement
  const style = getComputedStyle(root)
  const keys = [
    'background',
    'foreground',
    'card',
    'primary',
    'primary-foreground',
    'muted',
    'muted-foreground',
    'accent',
    'border',
    'input',
    'ring',
    'sidebar',
    'success',
    'warning',
    'destructive',
  ]
  return {
    value: {
      dark: root.classList.contains('dark'),
      colors: keys.map((key) => [key, style.getPropertyValue(`--${key}`).trim()]),
    },
  }
}

export async function connect(s) {
  el('meetCheck').hidden = !s.meet
  el('setiCheck').hidden = !s.seti
  el('agents').disabled = !s.seti
  if (!s.seti) {
    el('guide').textContent = s.meet
      ? 'Meet is connected. Connect your Seti tab next.'
      : 'Click the extension icon in your Seti agent tab and in Google Meet.'
    return
  }
  const theme = await inTab(s.seti, palette)
  const root = document.documentElement
  if (theme.colors[0][1]) {
    root.classList.toggle('dark', theme.dark)
  }
  for (const [key, value] of theme.colors) {
    if (CSS.supports('color', value)) {
      root.style.setProperty(`--${key}`, value)
    }
  }
  const { mods } = await api(s, '/api/mods')
  const mod = mods.find((m) => m.id === 'meet')
  Object.assign(s, { native: Boolean(mod?.running), blocked: Boolean(mod && !mod.running) })
  let guide = 'Click the extension icon in your Google Meet tab.'
  if (s.meet) {
    guide = s.native
      ? 'Meet Companion connected. Choose who follows this call.'
      : 'Connected through a temporary Seti channel.'
  }
  if (s.blocked) {
    guide = 'Enable Meet Companion in Seti Settings, Mods. Then click the extension in your agent tab again.'
  }
  el('guide').textContent = guide
}

const previous = new Map()
function feed(id, items, empty) {
  const box = el(id)
  const key = JSON.stringify(items)
  if (previous.get(id) === key) {
    return
  }
  previous.set(id, key)
  const bottom = box.scrollHeight - box.scrollTop - box.clientHeight < 35
  const nodes = items.map(({ name, text, mine }) => {
    const row = document.createElement('div')
    if (mine) {
      row.className = 'mine'
    }
    if (name) {
      const label = document.createElement('b')
      label.textContent = name
      row.append(label)
    }
    row.append(text)
    return row
  })
  if (!nodes.length) {
    const p = document.createElement('div')
    p.className = 'empty'
    p.textContent = empty
    nodes.push(p)
  }
  box.replaceChildren(...nodes)
  if (bottom) {
    box.scrollTop = box.scrollHeight
  }
}
export function display(s, label) {
  el('state').dataset.mode = label
  el('roomCode').textContent = s.meet.path.slice(1)
  el('question').placeholder = `Message ${s.agent.title}...`
  const action = s.paused ? 'Resume' : 'Pause'
  el('pause').title = action
  el('pause').setAttribute('aria-label', action)
  icon(el('pause'), s.paused ? 'Play' : 'Pause')
  feed(
    'captions',
    s.lines
      .filter((l) => l.text)
      .slice(-40)
      .map((l) => ({ name: l.speaker, text: ` ${l.text}` })),
    'Waiting for speech...',
  )
  feed(
    'answers',
    s.chat.map((line) => {
      const mine = line.startsWith('You / ')
      return { mine, text: line.slice(mine ? 6 : s.agent.title.length + 3) }
    }),
    'Ask about the call here. Replies stay in Seti.',
  )
}
el('mode').onchange = () => {
  el('hint').textContent =
    el('mode').value === 'now'
      ? 'Live updates can start paid turns. Requires Wake.'
      : 'Captions are queued until you send a message.'
}
el('question').onkeydown = (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    event.currentTarget.form.requestSubmit()
  }
}
