import { ProgressBar } from '@/components/ProgressBar'
import { phaseLabel, phaseProgress, type PullPhase } from './pullPhase'

export function PullProgress({ phase, label }: { phase: PullPhase; label: string }) {
  return <div className="flex min-w-0 flex-1 items-center gap-3">
    <div className="min-w-0 flex-1"><ProgressBar value={phaseProgress(phase)} label={label} /></div>
    <span className="shrink-0 text-xs text-slate-500 tabular-nums">{phaseLabel(phase)}</span>
  </div>
}
