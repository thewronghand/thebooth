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

export function alignTakes(takes: readonly Take[], notes: readonly ScoreNote[], pitch: RecordedPitch, recorded: number, speaker: boolean): { takes: Take[]; lags: (number | null)[] } {
  const lags = new Map([...new Set(takes.map(({ route }) => route))].map((route) => {
    const sung = sungFrames(takes.filter((take) => take.route === route && !(speaker && take.vocals)), pitch)
    return [route, voiceLag(sung, notes)]
  }))
  return { takes: takes.flatMap((take) => shiftTakes([take], lags.get(take.route) ?? 0, recorded)), lags: [...lags.values()] }
}
