import { Copy, RotateCw, TriangleAlert } from 'lucide-react'
import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { recoverFromStaleBuild, reloadPage } from '@/components/stale-build-recovery'
import { Button } from '@/components/ui/button'
import { copyText } from '@/lib/copy'
import { isStaleBuildError, type StaleRecovery } from '@/lib/stale-build'
import { cn } from '@/lib/utils'

/** panel fills its area, row is one transcript line, item a status bar slot, inline a block. */
type FallbackKind = 'panel' | 'row' | 'item' | 'inline'

interface Props {
  /** What crashed, in the user's words, such as "Team chat"; also names it in the log. */
  name: string
  kind?: FallbackKind
  /** A change, such as another route, clears the crash and renders the children again. */
  resetKey?: unknown
  className?: string
  children: ReactNode
}

interface State {
  error: Error | null
  componentStack: string
  /** Set when a build file did not load: checking until Seti knows whether it reloads the page. */
  stale: StaleRecovery | 'checking' | null
  /** Bumped by Reload so the children mount from scratch. */
  attempt: number
}

const asError = (value: unknown) => (value instanceof Error ? value : new Error(String(value)))

function details(name: string, error: Error, componentStack: string): string {
  return [`${name}: ${error.message}`, error.stack ?? '', componentStack.trim()]
    .filter((part) => part !== '')
    .join('\n\n')
}

interface FallbackProps {
  name: string
  kind: FallbackKind
  error: Error
  componentStack: string
  className: string | undefined
  /** The crash is a build file that did not load, which only a page reload cures. */
  stale: boolean
  onReload: () => void
}

const STALE_HINT = 'A part of Seti did not load, usually because Seti was updated. Reload to get the current version.'
const STALE_RELOAD_DETAIL = 'Loads the page again with the current version of Seti, on this same view'

function ErrorText({ error }: { error: Error }) {
  return (
    <pre className="mt-1 max-h-40 overflow-auto bg-muted p-2 font-mono text-2xs break-all whitespace-pre-wrap text-muted-foreground calm:rounded-lg calm:p-2.5 calm:text-left">
      {error.message}
    </pre>
  )
}

function ItemFallback({ name, onReload }: Pick<FallbackProps, 'name' | 'onReload'>) {
  return (
    <Hint text={`${name} could not be shown. Click to reload it.`}>
      <button
        type="button"
        aria-label={`${name} could not be shown. Reload it`}
        className="flex h-full items-center px-2 text-destructive outline-none hover:bg-foreground/10 focus-visible:bg-foreground/10"
        onClick={onReload}
      >
        <TriangleAlert className="size-3" aria-hidden />
      </button>
    </Hint>
  )
}

function RowFallback({ name, error, componentStack, className }: Omit<FallbackProps, 'kind' | 'stale' | 'onReload'>) {
  return (
    <div role="note" className={cn('text-xs text-muted-foreground', className)}>
      <details>
        <summary className="flex cursor-pointer items-center gap-2">
          <TriangleAlert className="size-3.5 shrink-0 text-destructive" aria-hidden />
          <span>This message could not be shown.</span>
        </summary>
        <ErrorText error={error} />
        <Button
          size="xs"
          variant="ghost"
          className="mt-1"
          onClick={() => {
            void copyText(details(name, error, componentStack), 'Details')
          }}
        >
          <Copy />
          Copy details
        </Button>
      </details>
    </div>
  )
}

/** A crashed panel in the Calm layout: centred under a failure tile, with rounded controls. */
const CALM_FALLBACK =
  'calm:items-center calm:text-center calm:[&_[data-slot=button]]:rounded-lg calm:[&_[data-slot=button]]:h-9 calm:[&_[data-slot=button]]:px-3.5 calm:[&_[data-slot=button]]:text-sm'

/** A status bar slot and a transcript line stay quiet for the moment before the page reloads. */
const UPDATING_CLASS: Record<FallbackKind, string> = { panel: 'p-6', inline: 'p-3', row: 'sr-only', item: 'sr-only' }

function Updating({ kind }: { kind: FallbackKind }) {
  return (
    <div role="status" className={cn('text-sm text-muted-foreground', UPDATING_CLASS[kind])}>
      Updating Seti...
    </div>
  )
}

function PanelFallback({ name, kind, error, componentStack, className, stale, onReload }: FallbackProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex min-w-0 flex-col gap-2 text-xs',
        kind === 'panel' ? 'h-full justify-center overflow-y-auto p-6' : 'p-3',
        className,
      )}
    >
      <div className={cn('flex w-full min-w-0 flex-col gap-2', kind === 'panel' && 'mx-auto max-w-lg', CALM_FALLBACK)}>
        <p className="flex items-center gap-2 text-sm font-medium calm:flex-col calm:gap-3.5 calm:text-[0.9375rem] calm:font-semibold">
          <span className="contents calm:grid calm:size-11 calm:place-items-center calm:rounded-xl calm:bg-destructive/15">
            <TriangleAlert className="size-4 shrink-0 text-destructive calm:size-5" aria-hidden />
          </span>
          {name} could not be shown.
        </p>
        <p className="text-muted-foreground calm:text-sm">
          {stale ? STALE_HINT : 'The rest of Seti still works. Reload this panel to try again.'}
        </p>
        <details>
          <summary className="cursor-pointer text-muted-foreground">Error details</summary>
          <ErrorText error={error} />
        </details>
        <div className="flex flex-wrap gap-1.5 calm:mt-1 calm:justify-center">
          <Hint text={stale ? STALE_RELOAD_DETAIL : undefined}>
            <Button size="sm" variant="outline" onClick={onReload}>
              <RotateCw />
              {stale ? 'Reload' : 'Reload this panel'}
            </Button>
          </Hint>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              void copyText(details(name, error, componentStack), 'Details')
            }}
          >
            <Copy />
            Copy details
          </Button>
        </div>
      </div>
    </div>
  )
}

/** Keeps a render crash inside one area, with a way to reload it, instead of blanking the app. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null, componentStack: '', stale: null, attempt: 0 }

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: asError(error), stale: isStaleBuildError(error) ? 'checking' : null }
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    const componentStack = info.componentStack ?? ''
    this.setState({ componentStack })
    // eslint-disable-next-line no-console -- crashes are reported to the browser console
    console.error(`Seti could not render ${this.props.name}:`, asError(error), componentStack)
    if (isStaleBuildError(error)) {
      void recoverFromStaleBuild().then((stale) => {
        this.setState((state) => (state.error === error ? { stale } : null))
      })
    }
  }

  override componentDidUpdate(previous: Props): void {
    if (this.state.error !== null && !Object.is(previous.resetKey, this.props.resetKey)) {
      this.reload()
    }
  }

  reload = (): void => {
    this.setState((state) => ({ error: null, componentStack: '', stale: null, attempt: state.attempt + 1 }))
  }

  override render(): ReactNode {
    const { error, componentStack, stale, attempt } = this.state
    const { name, kind = 'panel', className, children } = this.props
    if (error === null) {
      return <Fragment key={attempt}>{children}</Fragment>
    }
    if (stale === 'checking' || stale === 'reload') {
      return <Updating kind={kind} />
    }
    const onReload = stale === null ? this.reload : reloadPage
    if (kind === 'item') {
      return <ItemFallback name={name} onReload={onReload} />
    }
    if (kind === 'row') {
      return <RowFallback name={name} error={error} componentStack={componentStack} className={className} />
    }
    return (
      <PanelFallback
        name={name}
        kind={kind}
        error={error}
        componentStack={componentStack}
        className={className}
        stale={stale !== null}
        onReload={onReload}
      />
    )
  }
}
