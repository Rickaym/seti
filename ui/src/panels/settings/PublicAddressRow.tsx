import type { PublicAddresses, PublicSurface } from '@seti/shared'
import { Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, apiPut, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useBusy } from '@/hooks/useBusy'
import { toast } from '@/lib/toast'
import { SettingRow } from './layout'

const COPY: Readonly<Record<PublicSurface, { example: string; description: string; what: string }>> = {
  share: {
    example: 'https://share.example.com',
    description:
      "A hostname of its own for share links, so they open where Seti does not. It answers share links and nothing else. Leave it empty to use Seti's own.",
    what: 'share links',
  },
  hooks: {
    example: 'https://hooks.example.com',
    description:
      "A hostname of its own that senders post webhooks to. It answers webhooks and nothing else. Leave it empty to use Seti's own.",
    what: 'webhooks',
  },
}

/** The hostname one public surface is served on; only the user sets it. */
export function PublicAddressRow({
  surface,
  onSaved,
}: {
  surface: PublicSurface
  onSaved?: (next: PublicAddresses) => void
}) {
  const { busy, run } = useBusy()
  const [saved, setSaved] = useState<string | null>(null)
  const [value, setValue] = useState('')
  useEffect(() => {
    apiGet<PublicAddresses>('/public-addresses').then(
      (addresses) => {
        setSaved(addresses[surface])
        setValue(addresses[surface] ?? '')
      },
      (e: unknown) => {
        toast.error(errorText(e))
      },
    )
  }, [surface])
  const copy = COPY[surface]
  const url = value.trim() === '' ? null : value.trim()
  const save = async () => {
    const done = await run(async () => {
      const next = await apiPut<PublicAddresses>(`/public-addresses/${surface}`, { url })
      setSaved(next[surface])
      setValue(next[surface] ?? '')
      onSaved?.(next)
    })
    if (done) {
      toast.success(url === null ? `Seti's own host serves ${copy.what}` : 'Public address saved')
    }
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <SettingRow label="Public address" description={copy.description} stack>
        <Input
          aria-label="Public address"
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={copy.example}
          className="w-64 font-mono max-md:w-full"
          value={value}
          onChange={(event) => {
            setValue(event.target.value)
          }}
        />
        <Button type="submit" size="sm" disabled={busy || url === saved}>
          <Save />
          Save
        </Button>
      </SettingRow>
    </form>
  )
}
