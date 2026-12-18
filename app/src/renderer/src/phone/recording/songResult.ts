import { finalScore, type FinalScore } from '@/features/practice/recording/finalScore'
import { RECORDED_RATE, type Take } from '@/features/practice/recording/songRecorder'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import type { PracticeTrack } from '@/features/practice/engine/practiceEngine'
import { HOP_SECONDS } from '@/features/practice/scoring/pitch'
import { alignTakes, type HalfLags } from './alignTakes'
import { backingFor, type Shift } from './backing'
import { keyRuns, loudness, placeVoice, segmentsOf, voiceGain, type Mixable, type Segment } from './mix'
import type { RunJob } from './scoring/jobs'
import { lyricLines } from './scoring/lyricLines'
import { readVoice, type RecordedSource } from './scoring/readVoice'

export type Stage = 'clean' | 'pitch' | 'mix'
export interface SongResult { final: FinalScore; lags: (number | null)[]; halves: HalfLags[]; start: number; duration: number; speaker: boolean; segments: Segment[]; mix: Mixable }
export interface Tools { run: RunJob; decode: (track: 'mr' | 'vocals') => Promise<PracticeTrack>; shift?: Shift }

function loudnessOf({ buffer, gain }: PracticeTrack): number {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel))
  return loudness(buffer.length, (index) => channels.reduce((sum, channel) => sum + channel[index], 0) / channels.length) * gain
}

export async function resultOf({ notes: rows, subtitles }: Pick<PracticeFile, 'notes' | 'subtitles'>, recorded: readonly Take[], source: RecordedSource, { run, decode, shift }: Tools, onStage: (stage: Stage, progress: number | null) => void, signal: AbortSignal): Promise<SongResult> {
  const { speaker, clean, f0, voice } = await readVoice(source, run, onStage)
  signal.throwIfAborted()
  onStage('mix', null)
  const notes = rows.map(([start, end, midi]) => ({ start, end, midi }))
  const pitch = { hop: HOP_SECONDS, f0 }
  const { takes, lags, halves } = alignTakes(recorded, notes, pitch, source.frames, speaker)
  const final = finalScore({ notes, takes, pitch, lines: lyricLines(subtitles), speaker, clean })
  const segments = segmentsOf(takes)
  const runs = keyRuns(segments)
  const origin = runs[0].start
  const size = runs[runs.length - 1].end - origin
  const sung = placeVoice(voice, segments, origin, size)
  const original = loudnessOf(await decode('vocals'))
  signal.throwIfAborted()
  const { buffer, gain } = await decode('mr')
  signal.throwIfAborted()
  const backing = await backingFor(buffer, gain, runs, shift)
  signal.throwIfAborted()
  return {
    final, lags, halves, speaker, segments, start: origin / RECORDED_RATE, duration: size / RECORDED_RATE,
    mix: { backing: backing.sound, voice: sung, gains: { backing: backing.gain, voice: voiceGain(sung, original) }, fadeIn: origin > 0 }
  }
}
