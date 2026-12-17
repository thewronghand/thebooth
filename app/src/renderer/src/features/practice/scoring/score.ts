import { HOP_SECONDS } from './pitch'

export interface ScoreNote { start: number; end: number; midi: number }
export interface SungFrame { position: number; semitones: number; midi: number | null }
export interface NoteResult { heard: number; hit: number; rhythm: number | null }
export interface ScoreSummary { value: number; pitch: number; rhythm: number; heard: number }
interface Attempt { last: number; heard: number; hit: number; entered: boolean; run: number; runStart: number; onset: number | null }
interface Target extends ScoreNote { lead: number; joined: boolean }

const PITCH_POINTS = 80
const RHYTHM_POINTS = 20
const TOLERANCE_SEMITONES = 1
const ESTIMATE_ERROR_SEMITONES = 0.1
const LEAD_SECONDS = 0.3
const ON_TIME_SECONDS = 0.1
const TOO_LATE_SECONDS = 0.3
const ENTRY_SECONDS = 0.02
const ONSET_FRAMES = 3
const MIN_COVERAGE = 0.5
const MAX_GAP_SECONDS = 0.035
const JITTER_SECONDS = 0.05
const SEEK_SECONDS = 0.1
const EDGE_SECONDS = 0.002

export function foldNear(midi: number, reference: number): number {
  return midi - 12 * Math.round((midi - reference) / 12)
}

export function matches(midi: number, target: number): boolean {
  return Math.abs(foldNear(midi, target) - target) <= TOLERANCE_SEMITONES + ESTIMATE_ERROR_SEMITONES
}

export function rhythmOf(error: number): number {
  return Math.max(0, Math.min(1, (TOO_LATE_SECONDS - Math.abs(error)) / (TOO_LATE_SECONDS - ON_TIME_SECONDS)))
}

export function isHit(result: NoteResult): boolean {
  return result.hit >= result.heard / 2
}

export function summarize(results: readonly (NoteResult | null)[]): ScoreSummary | null {
  let heard = 0
  let hit = 0
  let timed = 0
  let onTime = 0
  for (const result of results) {
    if (!result) continue
    heard += result.heard
    hit += result.hit
    if (result.rhythm === null) continue
    timed += result.heard
    onTime += result.heard * result.rhythm
  }
  if (heard === 0) return null
  const pitch = hit / heard
  const rhythm = timed === 0 ? pitch : onTime / timed
  return { value: Math.round(PITCH_POINTS * pitch + RHYTHM_POINTS * rhythm), pitch, rhythm, heard }
}

export class SongScore {
  readonly notes: readonly ScoreNote[]
  readonly results: (NoteResult | null)[]
  private readonly targets: readonly Target[]
  private readonly attempts: (Attempt | null)[]
  private last: number | null = null

  constructor(notes: readonly ScoreNote[], duration = Infinity) {
    this.notes = notes.filter((note) => note.start < duration).map((note) => ({ ...note, end: Math.min(note.end, duration) })).sort((a, b) => a.start - b.start)
    this.targets = this.notes.map((note, index) => {
      const previous = this.notes[index - 1]?.end ?? -Infinity
      const joined = previous > note.start - LEAD_SECONDS
      return { ...note, joined, lead: joined ? Math.min(previous, note.start) : note.start - LEAD_SECONDS }
    })
    this.results = this.notes.map(() => null)
    this.attempts = this.notes.map(() => null)
  }

  get value(): number | null { return summarize(this.results)?.value ?? null }

  sing(frame: SungFrame): void {
    const { position } = frame
    const previous = this.last
    if (previous !== null && position <= previous && previous - position < JITTER_SECONDS) return
    const follows = previous !== null && position > previous && position - previous <= MAX_GAP_SECONDS
    const step = follows ? position - previous : HOP_SECONDS
    this.last = position
    this.targets.forEach((target, index) => {
      if (target.lead <= position && position < target.end) this.track(target, index, step, frame)
    })
  }

  private track(target: Target, index: number, step: number, { position, semitones, midi }: SungFrame): void {
    let attempt = this.attempts[index]
    if (!attempt || position < attempt.last || position - attempt.last > SEEK_SECONDS) {
      attempt = { last: position, heard: 0, hit: 0, entered: position <= target.start + ENTRY_SECONDS, run: 0, runStart: 0, onset: null }
      this.attempts[index] = attempt
    }
    attempt.last = position
    const right = midi !== null && matches(midi, target.midi + semitones)
    if (right && attempt.run === 0) attempt.runStart = position
    attempt.run = right ? attempt.run + 1 : 0
    if (position < target.start) return
    attempt.heard += step
    if (right) attempt.hit += step
    if (attempt.onset === null && attempt.run >= ONSET_FRAMES) {
      attempt.onset = target.joined && attempt.runStart <= target.lead + HOP_SECONDS ? 0 : attempt.runStart - target.start
    }
    if (position < target.end - HOP_SECONDS - EDGE_SECONDS || attempt.heard < (target.end - target.start) * MIN_COVERAGE) return
    this.results[index] = { heard: attempt.heard, hit: attempt.hit, rhythm: attempt.entered ? attempt.onset === null ? 0 : rhythmOf(attempt.onset) : null }
  }
}
