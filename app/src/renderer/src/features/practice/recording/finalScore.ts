import { HOP_SECONDS, midiOf } from '@/features/practice/scoring/pitch'
import { foldNear, matches, SongScore, summarize, type ScoreNote, type ScoreSummary, type SungFrame } from '@/features/practice/scoring/score'
import { RECORDED_RATE, type Take } from './songRecorder'

export interface RecordedPitch { hop: number; f0: number[] }
export interface Line { start: number; text: string }
export type Leaning = 'high' | 'low' | null
export interface Section { start: number; end: number; text: string | null; score: ScoreSummary | null; leaning: Leaning }
export type FinalScore = { score: ScoreSummary; share: number; sections: Section[]; vocalsSkipped: boolean } | { refusal: string }

const MIN_HEARD_SECONDS = 5
const MIN_VOICED_SHARE = 0.1
const WINDOW_SECONDS = 15
const LINE_LEAD_SECONDS = 0.3
const MIN_LEANING_SHARE = 0.25
const MIN_SUNG_SHARE = 0.25

export const TOO_SHORT = '부른 음이 5초가 안 되어 점수를 내지 않았습니다.'
export const NOT_HEARD = '목소리가 거의 들리지 않아 점수를 내지 않았습니다.'
export const NOT_CLEAN = '스피커 소리와 목소리를 나누지 못해 점수를 내지 않았습니다. 이어폰을 끼고 부르면 점수가 나옵니다.'
export const VOCALS_HEARD = '원곡 목소리가 스피커로 나와 내 목소리와 나눌 수 없어 점수를 내지 않았습니다. 원곡 목소리를 끄거나 이어폰을 끼고 부르면 점수가 나옵니다.'
export const VOCALS_SKIPPED = '원곡 목소리를 스피커로 켠 곳은 점수에서 뺐습니다.'

function sectionStarts(notes: readonly ScoreNote[], lines: readonly Line[]): { start: number; text: string | null }[] {
  if (lines.length) return [{ start: -Infinity, text: null }, ...lines.map(({ start, text }) => ({ start: start - LINE_LEAD_SECONDS, text })).sort((a, b) => a.start - b.start)]
  const last = notes.at(-1)?.start ?? 0
  return Array.from({ length: Math.floor(last / WINDOW_SECONDS) + 1 }, (_, index) => ({ start: index * WINDOW_SECONDS, text: null }))
}

function leaningOf(offsets: readonly number[], heard: number): Leaning {
  const high = offsets.filter((offset) => offset > 0 && !matches(offset, 0)).length
  const low = offsets.filter((offset) => offset < 0 && !matches(offset, 0)).length
  if (Math.max(high, low) * HOP_SECONDS < heard * MIN_LEANING_SHARE) return null
  return high >= low * 2 ? 'high' : low >= high * 2 ? 'low' : null
}

export function sungFrames(takes: readonly Take[], pitch: RecordedPitch): SungFrame[] {
  return takes.flatMap(({ frame, frames, position, semitones }) => {
    const first = Math.ceil(frame / RECORDED_RATE / pitch.hop)
    const last = Math.min(pitch.f0.length, Math.ceil((frame + frames) / RECORDED_RATE / pitch.hop))
    return Array.from({ length: Math.max(0, last - first) }, (_, offset) => {
      const index = first + offset
      const hz = pitch.f0[index]
      return { position: position + index * pitch.hop - frame / RECORDED_RATE, semitones, midi: hz > 0 ? midiOf(hz) : null }
    })
  })
}

export function finalScore({ notes, takes, pitch, lines, speaker, clean }: { notes: readonly ScoreNote[]; takes: readonly Take[]; pitch: RecordedPitch; lines: readonly Line[]; speaker: boolean; clean: boolean }): FinalScore {
  const scored = speaker ? takes.filter(({ vocals }) => !vocals) : takes
  const vocalsSkipped = scored.length < takes.length
  if (scored.length === 0 && vocalsSkipped) return { refusal: VOCALS_HEARD }
  if (!clean) return { refusal: NOT_CLEAN }
  const song = new SongScore(notes)
  const voices = new Map<number, number>()
  for (const sung of sungFrames(scored, pitch)) {
    song.sing(sung)
    const bin = Math.round(sung.position / HOP_SECONDS)
    if (sung.midi === null) voices.delete(bin)
    else voices.set(bin, sung.midi - sung.semitones)
  }
  const score = summarize(song.results)
  if (!score || score.heard < MIN_HEARD_SECONDS) return { refusal: vocalsSkipped ? VOCALS_HEARD : TOO_SHORT }
  const offsets = song.notes.map((note, index) => {
    if (!song.results[index]) return []
    const found: number[] = []
    for (let bin = Math.ceil(note.start / HOP_SECONDS); bin < note.end / HOP_SECONDS; bin += 1) {
      const midi = voices.get(bin)
      if (midi !== undefined) found.push(foldNear(midi, note.midi) - note.midi)
    }
    return found
  })
  const voiced = offsets.reduce((total, found) => total + found.length, 0) * HOP_SECONDS
  if (voiced < score.heard * MIN_VOICED_SHARE) return { refusal: NOT_HEARD }
  const lengthOf = (at: number) => song.notes[at].end - song.notes[at].start
  const sung = (at: number) => offsets[at].length * HOP_SECONDS >= lengthOf(at) * MIN_SUNG_SHARE
  const starts = sectionStarts(song.notes, lines)
  const sections = starts.flatMap(({ start, text }, index): Section[] => {
    const end = starts[index + 1]?.start ?? Infinity
    const inside = song.notes.flatMap((note, at) => note.start >= start && note.start < end ? [at] : [])
    const part = summarize(inside.map((at) => song.results[at]))
    if (!part) return []
    const heard = inside.filter((at) => song.results[at])
    return [{ start: song.notes[heard[0]].start, end: Math.max(...heard.map((at) => song.notes[at].end)), text, score: heard.some(sung) ? part : null, leaning: leaningOf(heard.flatMap((at) => offsets[at]), part.heard) }]
  })
  const total = (notes: readonly number[]) => notes.reduce((seconds, at) => seconds + lengthOf(at), 0)
  const all = song.notes.map((_, at) => at)
  return { score, share: total(all.filter(sung)) / total(all), sections, vocalsSkipped }
}
