import type { ReactNode } from 'react'

/** An on/off switch at a settings row's right, as Seti's own rows have. */
export function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => {
        onChange(!on)
      }}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors after:absolute after:-inset-x-3 after:-inset-y-2 pointer-coarse:after:-inset-y-4 focus-ring motion-reduce:transition-none ${on ? 'bg-primary' : 'bg-input'}`}
    >
      <span
        className={`size-4 rounded-full bg-background shadow-sm transition-transform motion-reduce:transition-none ${on ? 'translate-x-4' : 'translate-x-0'}`}
      />
    </button>
  )
}

export function Row({
  icon,
  label,
  line,
  quiet = false,
  children,
}: {
  icon: ReactNode
  label: string
  line: string
  quiet?: boolean
  children?: ReactNode
}) {
  return (
    <div className={`flex min-h-11 min-w-0 items-center gap-3 py-2 ${quiet ? 'text-muted-foreground' : ''}`}>
      <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-ui font-medium">{label}</p>
        <p className="text-meta text-muted-foreground">{line}</p>
      </div>
      {children}
    </div>
  )
}

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col rounded-lg border border-border bg-card px-3 py-1">
      <h3 className="pt-2 text-meta font-medium text-muted-foreground">{title}</h3>
      <div className="flex flex-col divide-y divide-border">{children}</div>
    </section>
  )
}
