import { Checkbox } from '@thewrong/ui'

interface Props {
  name: string
  hint?: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}

export function ExportCard({ name, hint, checked, disabled = false, onChange }: Props) {
  return <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-surface px-3 py-2.5 text-sm has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
    <Checkbox.Line size={20} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    {hint ? <span className="flex min-w-0 flex-col gap-0.5"><span className="font-medium">{name}</span><span className="text-xs text-slate-500">{hint}</span></span> : name}
  </label>
}
