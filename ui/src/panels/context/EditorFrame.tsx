import { Save } from 'lucide-react'
import type { ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { BackButton } from '@/components/SplitPane'
import { FindableTextarea } from '@/components/find/FindableTextarea'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useSaveShortcut } from '@/panels/context/useSaveShortcut'
import { CalmSettingsBody, CalmSettingsHeader } from '@/panels/settings/calm-page'

/** Back to the Context list, on a phone where the list and the page do not share the screen. */
const ContextBack = () => <BackButton section="context" label="context" />

/** A Context page in the Calm layout: the shared page scaffold, its body filling the height. */
export function CalmContextPage({
  title,
  description,
  tools,
  fill = false,
  aside,
  children,
}: {
  title: string
  description?: string | undefined
  tools?: ReactNode
  fill?: boolean
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <CalmSettingsBody
          narrow={false}
          fill={fill}
          header={
            <CalmSettingsHeader
              title={title}
              description={description}
              tools={tools}
              root="Context"
              back={<ContextBack />}
            />
          }
        >
          {children}
        </CalmSettingsBody>
      </div>
      {aside}
    </div>
  )
}

export function EditorFrame({
  title,
  subtitle,
  dirty,
  canSave,
  saving,
  saveLabel = 'Save',
  readOnly = false,
  onSave,
  actions,
  banner,
  aside,
  children,
}: {
  title: string
  subtitle: string
  dirty: boolean
  canSave: boolean
  saving: boolean
  saveLabel?: string
  /** Hides Save, for what Seti owns. */
  readOnly?: boolean
  onSave: () => void
  actions?: ReactNode
  banner?: ReactNode
  aside?: ReactNode
  children: ReactNode
}) {
  useSaveShortcut(() => {
    if (canSave && !saving && !readOnly) {
      onSave()
    }
  })
  const save = !readOnly && (
    <Hint text={`${saveLabel} (Ctrl+S)`}>
      <Button size="sm" onClick={onSave} disabled={!canSave || saving}>
        <Save />
        {saving ? 'Saving...' : saveLabel}
      </Button>
    </Hint>
  )

  return (
    <CalmContextPage
      title={title}
      description={subtitle}
      fill
      aside={aside}
      tools={
        <>
          {dirty && <Badge variant="outline">unsaved</Badge>}
          {actions}
          {save}
        </>
      }
    >
      {banner}
      {children}
    </CalmContextPage>
  )
}

/** A line across the editor; in Calm a rounded note in the column, quiet unless it is a conflict. */
export function Banner({ tone, children }: { tone: 'info' | 'danger'; children: ReactNode }) {
  const style =
    tone === 'danger'
      ? 'border-destructive/40 text-destructive bg-transparent'
      : 'border-transparent bg-accent text-muted-foreground'
  return (
    <div
      className={cn('flex shrink-0 items-center gap-3', 'flex-wrap rounded-xl border px-3.5 py-2.5 text-ui', style)}
      role="status"
    >
      {children}
    </div>
  )
}

export function CodeArea({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
}) {
  return (
    <FindableTextarea
      aria-label={label}
      spellCheck={false}
      boxClassName="flex-1 min-h-60"
      className={cn(
        'min-h-0 flex-1 resize-none font-mono [field-sizing:fixed]',
        'rounded-[14px]! bg-code px-4 py-3.5 text-ui md:text-ui leading-relaxed dark:bg-code',
      )}
      value={value}
      placeholder={placeholder}
      onChange={(e) => {
        onChange(e.target.value)
      }}
    />
  )
}
