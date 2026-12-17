import type { SshAuth } from '@seti/shared'
import { KeyRound, RectangleEllipsis } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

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
