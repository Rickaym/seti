// Keep revisable lines locally. Once sent, append only the continuation or an explicit correction.
export function sample(s, rows, baseline = false, time = new Date().toLocaleTimeString()) {
  for (const row of rows) {
    let line = s.lines.findLast((l) => l.id === row.id)
    if (!line || baseline) {
      line = { ...row, time, sent: '', skip: baseline ? row.text.length : 0 }
      if (baseline) {
        line.text = ''
      }
      s.lines.push(line)
    } else if (line.speaker === row.speaker) {
      line.text = row.text.slice(line.skip).trim()
    } else {
      s.lines.push({ ...row, time, sent: '', skip: 0 })
    }
  }
}

export function prepare(s) {
  if (s.pending) {
    return s.pending
  }
  const changed = []
  for (const [index, l] of s.lines.entries()) {
    if (!l.text || l.sent === l.text) {
      continue
    }
    const more = l.text.startsWith(l.sent) ? l.text.slice(l.sent.length).trim() : `[correction] ${l.text}`
    changed.push({ index, text: l.text, body: `${l.time} ${l.speaker}: ${more}` })
  }
  if (!changed.length) {
    return null
  }
  const text = changed.map((x) => x.body).join('\n')
  // Leave room under SETI's 2,000-character event detail limit.
  const chunks = text.match(/[\s\S]{1,950}/gu)
  Object.assign(s, { pending: { changed, queue: chunks.map((chunk) => ({ id: crypto.randomUUID(), text: chunk })) } })
  return s.pending
}

export function acknowledge(s) {
  const p = s.pending
  p.queue.shift()
  if (p.queue.length) {
    return
  }
  for (const row of p.changed) {
    Object.assign(s.lines[row.index], { sent: row.text })
  }
  Object.assign(s, { pending: null })
}
