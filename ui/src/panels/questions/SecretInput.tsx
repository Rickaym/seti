import { Eye, EyeOff } from 'lucide-react'
import { useState } from 'react'
import { Hint } from '@/components/Hint'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface SecretInputProps {
  name: string
  value: string
  onValue: (value: string) => void
}

/** The masked value field with its show and hide toggle. */
export function SecretInput({ name, value, onValue }: SecretInputProps) {
  const [shown, setShown] = useState(false)
  const toggle = shown ? 'Hide value' : 'Show value'
  return (
    <div className="flex items-center gap-1.5">
      <Input
        aria-label={`Value of ${name}`}
        type={shown ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        className="font-mono"
        placeholder="Enter the value"
        value={value}
        onChange={(event) => {
          onValue(event.target.value)
        }}
      />
      <Hint text={toggle}>
        <Button
          size="icon"
          variant="outline"
          aria-label={toggle}
          aria-pressed={shown}

          onClick={() => {
            setShown((prev) => !prev)
          }}
        >
          {shown ? <EyeOff /> : <Eye />}
        </Button>
      </Hint>
    </div>
  )
}
