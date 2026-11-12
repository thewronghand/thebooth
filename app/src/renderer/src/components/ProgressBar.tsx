interface Props {
  value: number | null
  label: string
}

export function ProgressBar({ value, label }: Props) {
  const percent = value === null ? null : Math.round(Math.max(0, Math.min(1, value)) * 100)
  return (
    <div className="h-2 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}>
      <div className={`h-full rounded-full bg-indigo-700 ${percent === null ? 'progress-indeterminate' : ''}`} style={{ width: percent === null ? '35%' : `${percent}%` }} />
    </div>
  )
}
