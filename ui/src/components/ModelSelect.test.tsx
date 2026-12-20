import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ModelSelect } from '@/components/ModelSelect'
import { RuntimeIcon } from '@/components/RuntimeIcon'
import { TooltipProvider } from '@/components/ui/tooltip'

const noop = () => undefined

describe('ModelSelect', () => {
  it('is a themed combobox named by its label, showing its placeholder', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ModelSelect label="Continue on" hint="Moves the agent" value="" placeholder="Continue on" onChange={noop} />
      </TooltipProvider>,
    )
    expect(html).toContain('role="combobox"')
    expect(html).toContain('aria-label="Continue on"')
    expect(html).toContain('Continue on</span>')
  })
})

describe('RuntimeIcon', () => {
  it('draws each runtime mark in the surrounding text colour', () => {
    expect(renderToStaticMarkup(<RuntimeIcon runtime="claude" className="size-3.5" />)).toContain(
      'data-service-icon="claude"',
    )
    expect(renderToStaticMarkup(<RuntimeIcon runtime="gemini" className="size-3.5" />)).toContain(
      'data-service-icon="google"',
    )
    const codex = renderToStaticMarkup(<RuntimeIcon runtime="codex" className="size-3.5" />)
    expect(codex).toContain('data-service-icon="codex"')
    expect(codex).toContain('fill="currentColor"')
    expect(codex).toContain('fill-rule="evenodd"')
  })
})
