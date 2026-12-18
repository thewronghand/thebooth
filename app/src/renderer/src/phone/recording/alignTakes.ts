import { sungFrames, type RecordedPitch } from '@/features/practice/recording/finalScore'
import { RECORDED_RATE, type Take } from '@/features/practice/recording/songRecorder'
import type { ScoreNote, SungFrame } from '@/features/practice/scoring/score'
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

export type HalfLags = [number | null, number | null]
export interface AlignedTakes { takes: Take[]; lags: (number | null)[]; halves: HalfLags[] }

export function halfLags(sung: readonly SungFrame[], notes: readonly ScoreNote[]): HalfLags {
  const ordered = [...sung].sort((a, b) => a.position - b.position)
  const middle = Math.floor(ordered.length / 2)
  return [voiceLag(ordered.slice(0, middle), notes), voiceLag(ordered.slice(middle), notes)]
}

export function alignTakes(takes: readonly Take[], notes: readonly ScoreNote[], pitch: RecordedPitch, recorded: number, speaker: boolean): AlignedTakes {
  const groups = [...new Set(takes.map(({ route }) => route))].map((route) => {
    const sung = sungFrames(takes.filter((take) => take.route === route && !(speaker && take.vocals)), pitch)
    return { route, lag: voiceLag(sung, notes), halves: halfLags(sung, notes) }
  })
  const lags = new Map(groups.map(({ route, lag }) => [route, lag]))
  return { takes: takes.flatMap((take) => shiftTakes([take], lags.get(take.route) ?? 0, recorded)), lags: [...lags.values()], halves: groups.map(({ halves }) => halves) }
}
