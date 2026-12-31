import { useMemo, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useJob } from '@/hooks/useJob'
import { errorMessage, type Api, type JobSnapshot, type RecordingAnalysis, type Song, type VocalNote } from '@/lib/api'
import { finalScore, type FinalScore, type Line, type RecordedPitch } from './finalScore'
import { recordingDesk } from './recordingDesk'
import type { KeptRecording } from './recordingStore'

export interface Result { analysis: RecordingAnalysis; final: FinalScore }
export type Scoring =
  | { state: 'working'; snapshot: JobSnapshot | null; cancel: () => void }
  | { state: 'stopped'; message: string | null; retry: () => void }
  | { state: 'ready'; result: Result }

const FAILED = '점수를 계산하지 못했습니다.'

function analysisIn(result: JobSnapshot['result']): RecordingAnalysis | null {
  return typeof result === 'object' && result !== null && 'voice_gain' in result ? result : null
}

export function useResult(api: Api, song: Song, recording: KeptRecording, lines: readonly Line[]): Scoring {
  const [attempt, setAttempt] = useState(0)
  const [jobId, setJobId] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [material, setMaterial] = useState<{ pitch: RecordedPitch; notes: VocalNote[] } | null>(null)
  const [resting, setResting] = useState(recording.scoreError)
  const { snapshot, error } = useJob(jobId)
  const method = song.export_defaults?.mr_method ?? 'stems'
  const { id, takes } = recording
  useAbortableEffect((signal) => {
    if (resting !== null) return
    void recordingDesk.startJob(id, api, () => api.analyzeRecording(song.id, id, { takes: takes.map(({ frame, frames, position, semitones }) => ({ frame, frames, position, semitones })), mr_method: method })).then((started) => {
      const stop = () => { void api.cancelJob(started).catch(() => {}) }
      if (signal.aborted) { stop(); return }
      signal.addEventListener('abort', stop)
      setJobId(started)
    }).catch((reason: unknown) => { if (!signal.aborted) setFailure(errorMessage(reason, FAILED)) })
  }, [api, song.id, id, takes, method, attempt, resting])
  const gpuError = snapshot?.detail?.kind === 'gpu' ? snapshot.error ?? FAILED : null
  useApplyEffect(() => { if (gpuError !== null) recordingDesk.scoreStopped(id, gpuError) }, [id, gpuError])
  const done = snapshot?.status === 'done'
  useAbortableEffect((signal) => {
    if (!done) return
    void Promise.all([api.recordedPitch(song.id, id, signal), api.getNotes(song.id, signal)]).then(([pitch, { notes }]) => {
      if (!signal.aborted) setMaterial({ pitch, notes })
    }).catch((reason: unknown) => { if (!signal.aborted) setFailure(errorMessage(reason, FAILED)) })
  }, [api, song.id, id, done])
  const analysis = done ? analysisIn(snapshot.result) : null
  const final = useMemo(() => material && analysis
    ? finalScore({ notes: material.notes.map(([start, end, midi]) => ({ start, end, midi })), takes, pitch: material.pitch, lines, speaker: analysis.speaker, clean: analysis.clean })
    : null, [material, analysis, takes, lines])

  const retry = () => { recordingDesk.scoreStopped(id, null); setResting(null); setJobId(null); setFailure(null); setMaterial(null); setAttempt((value) => value + 1) }
  if (analysis && final) return { state: 'ready', result: { analysis, final } }
  const stopped = snapshot?.status === 'failed' || snapshot?.status === 'cancelled'
  const message = resting ?? failure ?? error ?? (snapshot?.status === 'failed' ? snapshot.error ?? FAILED : null)
  if (message !== null || stopped) return { state: 'stopped', message, retry }
  return { state: 'working', snapshot, cancel: () => { if (jobId) void api.cancelJob(jobId).catch((reason: unknown) => setFailure(errorMessage(reason, FAILED))) } }
}
