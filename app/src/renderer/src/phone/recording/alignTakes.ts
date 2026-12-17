import { sungFrames, type RecordedPitch } from '@/features/practice/recording/finalScore'
import { RECORDED_RATE, type Take } from '@/features/practice/recording/songRecorder'
import type { ScoreNote } from '@/features/practice/scoring/score'
import { voiceLag } from '@/features/practice/scoring/voiceLag'

export function shiftTakes(takes: readonly Take[], lag: number, recorded: number): Take[] {
  const shift = Math.round(lag * RECORDED_RATE)
  return takes.flatMap((take) => {
    const first = take.frame + shift
    const frame = Math.max(0, first)
    const frames = Math.min(recorded, first + take.frames) - frame
    return frames > 0 ? [{ ...take, frame, frames, position: take.position + (frame - first) / RECORDED_RATE }] : []
  })
}

export function alignTakes(takes: readonly Take[], notes: readonly ScoreNote[], pitch: RecordedPitch, recorded: number, speaker: boolean): { takes: Take[]; lag: number | null } {
  const sung = sungFrames(speaker ? takes.filter(({ vocals }) => !vocals) : takes, pitch)
  const lag = voiceLag(sung, notes)
  return { takes: shiftTakes(takes, lag ?? 0, recorded), lag }
}
