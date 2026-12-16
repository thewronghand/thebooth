import { hasNotes, totalSemitones } from '@/features/songs/songLogic'
import type { Song } from '@/lib/api'
import { clampSemitones, type PracticeOptions } from './engine/practiceEngine'

export function practiceLock(song: Song): string | null {
  if (song.job?.kind === 'make') return '만드는 중입니다. 끝난 뒤 연습할 수 있습니다.'
  return song.status.separation === 'ready' ? null : '먼저 만들기를 마쳐 주세요.'
}

export function initialPractice(song: Song, remembered: PracticeOptions | null): PracticeOptions {
  const options = remembered ?? {
    semitones: clampSemitones(totalSemitones(song.export_defaults?.variants?.[0] ?? { key: 0, gender: null })),
    vocals: false,
    guide: song.export_defaults?.guide ?? false
  }
  return { ...options, guide: options.guide && hasNotes(song) }
}
