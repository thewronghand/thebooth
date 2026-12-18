import { HOP_SECONDS } from './pitch'
import type { ScoreNote, SungFrame } from './score'

const EARLIEST_SECONDS = -0.2
export const LONGEST_LAG_SECONDS = 2
const STEP_FRAMES = 2
const OCTAVE = 12
const BINS_PER_SEMITONE = 2
const BINS = OCTAVE * BINS_PER_SEMITONE
const MIN_MATCHED_SECONDS = 8
const MIN_STANDOUT = 0.25
const MIN_AGREEMENT = 0.45
const TOP_SHARE = 0.9

function notesByFrame(notes: readonly ScoreNote[]): Float32Array {
  const frames = new Float32Array(Math.ceil(notes.reduce((end, note) => Math.max(end, note.end), 0) / HOP_SECONDS) + 1).fill(NaN)
  for (const { start, end, midi } of notes) frames.fill(midi, Math.round(start / HOP_SECONDS), Math.round(end / HOP_SECONDS))
  return frames
}

function steadiest(counts: Uint32Array): number {
  return counts.reduce((most, count, bin) => Math.max(most, count + counts[(bin + 1) % BINS] + counts[(bin + BINS - 1) % BINS]), 0)
}

export function voiceLag(sung: readonly SungFrame[], notes: readonly ScoreNote[]): number | null {
  const targets = notesByFrame(notes)
  const voiced = sung.flatMap(({ position, semitones, midi }) => midi === null ? [] : [{ at: Math.round(position / HOP_SECONDS), midi: midi - semitones }])
  const lags: number[] = []
  for (let lag = Math.round(EARLIEST_SECONDS / HOP_SECONDS); lag <= Math.round(LONGEST_LAG_SECONDS / HOP_SECONDS); lag += STEP_FRAMES) lags.push(lag)
  const scans = lags.map((lag) => {
    const counts = new Uint32Array(BINS)
    for (const { at, midi } of voiced) {
      const target = targets[at - lag]
      if (target >= 0) counts[(Math.round((midi - target) * BINS_PER_SEMITONE) % BINS + BINS) % BINS] += 1
    }
    return { steady: steadiest(counts), met: counts.reduce((sum, count) => sum + count, 0) }
  })
  const matched = scans.map(({ steady }) => steady)
  const best = Math.max(...matched)
  const least = Math.min(...matched)
  const peak = matched.indexOf(best)
  if (best * HOP_SECONDS < MIN_MATCHED_SECONDS || best - least < best * MIN_STANDOUT || best < scans[peak].met * MIN_AGREEMENT) return null
  const floor = least + (best - least) * TOP_SHARE
  let first = peak
  let last = peak
  while (matched[first - 1] >= floor) first -= 1
  while (matched[last + 1] >= floor) last += 1
  if (first === 0 || last === lags.length - 1) return null
  return (lags[first] + lags[last]) / 2 * HOP_SECONDS
}
