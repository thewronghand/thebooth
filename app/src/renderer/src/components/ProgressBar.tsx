import { Progress } from '@thewrong/ui'

interface Props {
  value: number | null
  label: string
}

export function ProgressBar({ value, label }: Props) {
  if (value !== null) return <Progress value={Math.round(Math.max(0, Math.min(1, value)) * 100)} aria-label={label} />
  return <Progress aria-label={label} />
}
