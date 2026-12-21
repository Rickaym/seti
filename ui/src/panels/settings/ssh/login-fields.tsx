import type { SshAuth, SshLoginRefusal } from '@seti/shared'
import { KeyRound, RectangleEllipsis, TriangleAlert } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'

const CHOICES: { auth: SshAuth; label: string; hint: string; Icon: typeof KeyRound }[] = [
  { auth: 'key', label: 'Key', hint: 'Log in with one of your SSH keys', Icon: KeyRound },
  {
    auth: 'password',
    label: 'Password',
    hint: 'For a server that takes only a password; Seti seals it and agents never see it',
    Icon: RectangleEllipsis,
  },
]

/** How a host logs in: Key or Password, as two pressed buttons. */
export function LoginChoice({ value, onChange }: { value: SshAuth; onChange: (auth: SshAuth) => void }) {
  return (
    <div role="group" aria-label="Login" className="flex w-full gap-1.5">
      {CHOICES.map(({ auth, label, hint, Icon }) => (
        <Hint key={auth} text={hint}>
          <Button
            size="sm"
            variant="outline"
            aria-pressed={value === auth}
            className="flex-1 aria-pressed:border-input aria-pressed:bg-accent aria-pressed:text-foreground dark:aria-pressed:bg-accent"
            onClick={() => {
              onChange(auth)
            }}
          >
            <Icon />
            {label}
          </Button>
        </Hint>
      ))}
    </div>
  )
}

/** Why Seti stopped logging in with the password, and the two ways to let it try again. */
export function RefusedLine({ refusal }: { refusal: SshLoginRefusal }) {
  return (
    <p role="status" className="flex items-start gap-1.5 text-sm text-warning-text">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>
        Seti stopped logging in with it: {refusal.reason} Type the password again and save, or run Check host.
      </span>
    </p>
  )
}

/** The password field: empty keeps a saved password, so a value is never shown again. */
export function PasswordField({
  value,
  saved,
  onChange,
}: {
  value: string
  saved: boolean
  onChange: (next: string) => void
}) {
  return (
    <Input
      type="password"
      aria-label="Password"
      autoComplete="new-password"
      spellCheck={false}
      className="w-full font-mono"
      placeholder={saved ? 'Saved: type to replace it' : 'Password'}
      value={value}
      onChange={(event) => {
        onChange(event.target.value)
      }}
    />
  )
}

export function FreshConnection({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <div className="text-sm font-medium">Fresh connection for each session</div>
        <p className="text-xs text-muted-foreground">
          For SFTP servers that stall on reuse. Each SSH, SCP or SFTP session needs a new login. Group transfers in one
          batch to stay within login limits.
        </p>
      </div>
      <Switch aria-label="Fresh connection for each session" checked={value} onCheckedChange={onChange} />
    </div>
  )
}
