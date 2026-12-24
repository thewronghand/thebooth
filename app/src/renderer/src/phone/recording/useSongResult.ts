import { useState } from 'react'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import type { KeptRecording } from '@/features/practice/recording/recordingStore'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { decodeOffline } from '@/phone/practiceSound'
import { withJobs } from './openWorkers'
import { recordedSource } from './phoneDesk'
import { resultOf, type SongResult, type Stage } from './songResult'
import { reportFailure } from '@shared/reportFailure'

export type Scoring =
  | { state: 'working'; stage: Stage; progress: number | null; cancel: () => void }
  | { state: 'stopped'; failed: boolean; retry: () => void }
  | { state: 'ready'; result: SongResult }
type Step = { name: 'working'; stage: Stage; progress: number | null } | { name: 'stopped'; failed: boolean } | { name: 'ready'; result: SongResult }

const FIRST: Step = { name: 'working', stage: 'clean', progress: 0 }

const shownLag = (lag: number | null) => lag === null ? '정하지 못함' : `${lag.toFixed(2)}초`

export function useSongResult(file: PracticeFile, { id, takes, frames }: KeptRecording): Scoring {
  const [attempt, setAttempt] = useState<{ stop: AbortController }>(() => ({ stop: new AbortController() }))
  const [step, setStep] = useState<Step>(FIRST)
  useAbortableEffect((left) => {
    const signal = AbortSignal.any([left, attempt.stop.signal])
    withJobs(signal, (run) => resultOf(file, takes, recordedSource({ id, frames }), { run, decode: (track) => decodeOffline(file.audio, file.audio[track]) },
      (stage, progress) => { if (!signal.aborted) setStep({ name: 'working', stage, progress }) }, signal))
      .then((result) => {
        if (signal.aborted) return
        console.info(`[recording] 목소리 지연 ${result.lags.map(shownLag).join(', ')}`)
        console.info(`[recording] 구간별 목소리 지연 ${result.halves.map((halves) => halves.map(shownLag).join(', ')).join(' / ')}`)
        setStep({ name: 'ready', result })
      })
      .catch((reason: unknown) => {
        if (signal.aborted) return
        reportFailure('[recording] 점수를 계산하지 못했습니다.', reason)
        setStep({ name: 'stopped', failed: true })
      })
  }, [file, id, takes, frames, attempt])

  if (step.name === 'ready') return { state: 'ready', result: step.result }
  if (step.name === 'stopped') return { state: 'stopped', failed: step.failed, retry: () => { setStep(FIRST); setAttempt({ stop: new AbortController() }) } }
  return { state: 'working', stage: step.stage, progress: step.progress, cancel: () => { attempt.stop.abort(); setStep({ name: 'stopped', failed: false }) } }
}
