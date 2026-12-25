import { ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CHEVRON_TURN } from '@/lib/motion'
import { cn } from '@/lib/utils'
import { TerminalAliasesEditor } from './TerminalAliasesEditor'
import { TerminalFoldersEditor } from './TerminalFoldersEditor'

const EXAMPLES: { tool: string; folders: string; file: string }[] = [
  {
    tool: 'Neovim',
    folders: '~/.config/nvim and ~/.local/share/nvim; its program folder too when it is not under /usr',
    file: 'export PATH="$HOME/.local/nvim/bin:$PATH"',
  },
  {
    tool: 'zsh plugins',
    folders: 'the plugin manager folder, such as ~/.oh-my-zsh',
    file: 'export ZSH="$HOME/.oh-my-zsh"; source "$ZSH/oh-my-zsh.sh"',
  },
  {
    tool: 'A prompt theme',
    folders: 'its config file, such as ~/.config/starship.toml',
    file: 'eval "$(starship init zsh)"',
  },
]

function Guide() {
  return (
    <Collapsible className="group/guide border-y border-border">
      <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 text-left text-ui font-medium focus-ring">
        <ChevronRight
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground group-data-[state=open]/guide:rotate-90',
            CHEVRON_TURN,
          )}
        />
        Where things go
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2 text-meta text-muted-foreground">
        <p>
          List a tool's folders below, then load it from Aliases. The shell is your login shell when that is zsh, else
          bash; your own startup files stay out.
        </p>
        <ul className="flex flex-col gap-1.5">
          {EXAMPLES.map((example) => (
            <li key={example.tool}>
              <span className="font-medium text-foreground">{example.tool}:</span> list {example.folders}; in Aliases,{' '}
              <code className="font-mono break-all">{example.file}</code>
            </li>
          ))}
        </ul>
        <p>
          Everything listed is read-only. Install and update plugins in the home terminal. The terminal's home holds
          only what you list, ssh, toolchains and the runtime's files, with the agent's work folders at their own paths;
          tools the agent installed in its own home, such as in ~/.local/bin, are gone. The work folders and the
          runtime's files are the agent's writing, so a tool that reads them, such as claude, reads the agent's files.
          History, state, caches, /tmp and sockets go to a folder of the agent's that the agent cannot see.
        </p>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** The user's setup for the terminals they open in sandboxed agents: aliases and folders. */
export function AgentTerminalDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className="flex max-h-[92vh] min-h-0 flex-col gap-3 overflow-hidden sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>Agent terminals</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
          <p className="text-meta text-muted-foreground">
            For terminals you open in a sandboxed agent (This agent). The agent's own shells never load these, but the
            terminal opens in the agent's folders: a git-aware prompt reading the repository's config, a script or an
            editor's project settings there may be the agent's code, and it can read your aliases and every file in a
            listed folder. List only what you would show the agent, never keys or tokens.
          </p>
          <Guide />
          <TerminalAliasesEditor />
          <TerminalFoldersEditor />
        </div>
      </DialogContent>
    </Dialog>
  )
}
