import { Progress } from '@thewrong/ui'

interface Props {
  value: number | null
  label: string
}

export function ProgressBar({ value, label }: Props) {
  if (value !== null) return <Progress value={Math.round(Math.max(0, Math.min(1, value)) * 100)} aria-label={label} />
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-bg-subtle" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-primary progress-indeterminate" style={{ width: '35%' }} />
    </div>
  )
}
