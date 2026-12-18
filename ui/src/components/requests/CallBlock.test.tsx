import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CallBlock } from '@/components/requests/CallBlock'

const html = (json: string) =>
  renderToStaticMarkup(<CallBlock readable={null} noun="command" json={json} className="" />)

describe('a call block', () => {
  it('says the call holds hidden characters, and shows each as a marker', () => {
    const shown = html('{"command":"cat \u202Egpj.sh"}')
    expect(shown).toContain('Hidden characters, shown as &lt;U+...&gt;')
    expect(shown).toContain('cat &lt;U+202E&gt;gpj.sh')
    expect(shown).not.toContain('\u202E')
  })

  it('says nothing for a plain call', () => {
    expect(html('{"command":"make deploy"}')).not.toContain('Hidden characters')
  })
})
