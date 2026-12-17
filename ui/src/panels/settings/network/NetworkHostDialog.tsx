import {
  NETWORK_HOST_KINDS,
  NETWORK_KINDS,
  networkAddress,
  networkHostBody,
  parsePorts,
  portsText,
  type NetworkHost,
  type NetworkHostKind,
  type NetworkHostsStatus,
  type NetworkRule,
} from '@seti/shared'
import { Plus, Save } from 'lucide-react'
import { useState } from 'react'
import { apiPost, apiPut, errorText } from '@/api'
import { OptionSelect } from '@/components/OptionSelect'
import { CrudEditDialog, Field } from '@/components/crud/CrudForm'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'

interface HostForm {
  alias: string
  address: string
  kind: NetworkHostKind
  tcp: string
  udp: string
  private: boolean
}

const formOf = (host: NetworkHost | null): HostForm => ({
  alias: host?.alias ?? '',
  address: host?.address ?? '',
  kind: host?.kind ?? 'postgres',
  tcp: portsText(host?.rules ?? NETWORK_KINDS.postgres.rules, 'tcp'),
  udp: portsText(host?.rules ?? NETWORK_KINDS.postgres.rules, 'udp'),
  private: host?.private ?? false,
})

/** The form's rules, or the first part of a port field Seti cannot read. */
function rulesOf(form: HostForm): { rules: NetworkRule[] } | { error: string } {
  const tcp = parsePorts(form.tcp, 'tcp')
  const udp = parsePorts(form.udp, 'udp')
  if ('error' in tcp) {
    return { error: `TCP: ${tcp.error}` }
  }
  return 'error' in udp ? { error: `UDP: ${udp.error}` } : { rules: [...tcp.rules, ...udp.rules] }
}

const KIND_CHOICES = NETWORK_HOST_KINDS.map((kind) => ({ value: kind, label: NETWORK_KINDS[kind].label }))

const isKind = (value: string): value is NetworkHostKind => (NETWORK_HOST_KINDS as readonly string[]).includes(value)

/** Adds a network host, or with `host` changes one; its alias stays as it was made. */
export function NetworkHostDialog({
  host,
  onSaved,
  onClose,
}: {
  host: NetworkHost | null
  onSaved: (next: NetworkHostsStatus) => void
  onClose: () => void
}) {
  const [form, setForm] = useState<HostForm>(() => formOf(host))
  const [saving, setSaving] = useState(false)
  const patch = (next: Partial<HostForm>) => {
    setForm((prev) => ({ ...prev, ...next }))
  }
  const pickKind = (kind: NetworkHostKind) => {
    const { rules } = NETWORK_KINDS[kind]
    patch(kind === 'custom' ? { kind } : { kind, tcp: portsText(rules, 'tcp'), udp: portsText(rules, 'udp') })
  }
  const save = async () => {
    const read = rulesOf(form)
    if ('error' in read) {
      toast.error(read.error)
      return
    }
    const { rules } = read
    const parsed = networkHostBody.safeParse({ ...form, rules })
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? 'Check the host')
      return
    }
    setSaving(true)
    try {
      const body = { address: form.address, kind: form.kind, rules, private: form.private }
      onSaved(
        host === null
          ? await apiPost<NetworkHostsStatus>('/access/network-hosts', { alias: form.alias.trim(), ...body })
          : await apiPut<NetworkHostsStatus>(`/access/network-hosts/${encodeURIComponent(host.alias)}`, body),
      )
      toast.success(host === null ? `Added ${form.alias.trim()}` : `Saved ${host.alias}`)
      onClose()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setSaving(false)
    }
  }
  const text = (label: string, key: 'alias' | 'address' | 'tcp' | 'udp', placeholder: string, disabled = false) => (
    <Field label={label}>
      <Input
        aria-label={label}
        autoComplete="off"
        className="font-mono"
        placeholder={placeholder}
        disabled={disabled}
        value={form[key]}
        onChange={(event) => {
          patch({ [key]: event.target.value })
        }}
      />
    </Field>
  )
  const isName = networkAddress(form.address).kind === 'name'
  return (
    <CrudEditDialog
      open
      title={host === null ? 'New network host' : `Edit ${host.alias}`}
      onCancel={onClose}
      onSave={() => void save()}
      saving={saving}
      canSave={form.alias.trim() !== '' && form.address.trim() !== ''}
      saveLabel={host === null ? 'Add' : 'Save'}
      savingLabel={host === null ? 'Adding...' : 'Saving...'}
      saveIcon={host === null ? Plus : Save}
    >
      {text('Alias', 'alias', 'staging-db', host !== null)}
      {text('Address', 'address', 'db.example.com')}
      <Field label="Kind">
        <OptionSelect
          label="Kind"
          className="w-56 max-md:w-full"
          value={form.kind}
          choices={KIND_CHOICES}
          onChange={(next) => {
            if (isKind(next)) {
              pickKind(next)
            }
          }}
        />
      </Field>
      {isName ? (
        <Field label="Private network">
          <span className="flex min-h-9 items-center gap-2 text-meta text-muted-foreground">
            <Switch
              aria-label="Private network"
              checked={form.private}
              onCheckedChange={(checked) => {
                patch({ private: checked })
              }}
            />
            May resolve to a private address
          </span>
        </Field>
      ) : (
        <span aria-hidden />
      )}
      {text('TCP ports', 'tcp', '5432')}
      {text('UDP ports', 'udp', '10000-20000')}
      <p className="col-span-full text-xs text-muted-foreground">
        {NETWORK_KINDS[form.kind].caution} Off for every agent until its Access, its credential or the host&apos;s
        Default turns it on. Replies come back on the agent&apos;s own connections; nothing outside can connect in.
      </p>
    </CrudEditDialog>
  )
}
