import { useRef, useState, useSyncExternalStore } from 'react'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import type { MicCatalog } from '@/features/practice/mic/micInput'
import type { RecordedSound } from '@/features/practice/mic/messages'
import type { usePracticePlayer } from '@/features/practice/usePracticePlayer'
import { useScoring } from '@/features/practice/useScoring'
import { RECORDING_CUT, RECORDING_FAILED, type RecordingDesk } from './recordingStore'
import { reportFailure } from '@shared/reportFailure'

const logFailure = (reason: unknown) => reportFailure('[recording] 녹음을 남기지 못했습니다.', reason)

interface Options { mics?: MicCatalog; onHeardOut?: () => void }

export function useSongRecording(desk: RecordingDesk, songId: string, practice: ReturnType<typeof usePracticePlayer>, { mics, onHeardOut }: Options = {}) {
  const scoring = useScoring(practice.engine, practice.pause, record, mics)
  const kept = useSyncExternalStore(desk.subscribe, () => desk.keptFor(songId))
  const recorded = useSyncExternalStore(desk.subscribe, () => desk.recorded(songId))
  const [finishing, setFinishing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const since = useRef(0)

  function failed(reason?: unknown): void {
    if (reason) logFailure(reason)
    setError(desk.recorded(songId) ? RECORDING_CUT : RECORDING_FAILED)
    desk.changed()
  }
  function record(sound: RecordedSound, delay: number, route?: string): void {
    const engine = practice.engine.current
    if (!engine) return
    const before = desk.recorded(songId)
    if (!before && !engine.playing) return
    desk.recorderFor(songId, failed).add(sound, delay, (start, end) => engine.heardBetween(Math.max(start, since.current), end), route)
    if (!before && desk.recorded(songId)) desk.changed()
  }
  function startOver(): void {
    scoring.reset()
    since.current = practice.engine.current?.context.currentTime ?? 0
    desk.discard(songId)
    setError(null)
  }
  async function finish(): Promise<void> {
    practice.pause()
    setFinishing(true)
    await scoring.lastSound(desk.tailSeconds)
    scoring.turnOff()
    onHeardOut?.()
    try { await desk.keep(songId) } catch (reason) { failed(reason) } finally { setFinishing(false) }
  }
  function finishAtEnd(): boolean {
    if (practice.playing || practice.position < practice.duration) return false
    if (recorded) { void finish(); return true }
    startOver()
    return false
  }
  function endSeek(at: number): void {
    if (recorded && at >= practice.duration) practice.pause()
    practice.endSeek(at)
  }
  useReleaseEffect(() => { void desk.keep(songId).catch(logFailure) }, [desk, songId])

  return { scoring, kept, recorded, finishing, error, startOver, finish, finishAtEnd, endSeek }
}
