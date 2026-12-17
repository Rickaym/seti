import { useWhatsNew } from './mod-context'

/** The shell lines that update this install, with a copy button. */
export function CommandBlock({ title, command }: { title: string; command: string }) {
  const { CopyButton } = useWhatsNew().api.kit
  return (
    <div className="rounded-lg border border-border bg-muted/40">
      <div className="flex items-center justify-between gap-2 border-b border-border py-0.5 pr-1 pl-2">
        <span className="text-muted-foreground">{title}</span>
        <CopyButton text={command} label="Update command" />
      </div>
      <pre aria-label="Update command" className="overflow-x-auto p-2 font-mono text-xs">
        {command}
      </pre>
    </div>
  )
}
