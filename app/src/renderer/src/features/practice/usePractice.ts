import createStretch from 'signalsmith-stretch'
import stretchModuleUrl from 'signalsmith-stretch?url'
import { hasNotes } from '@/features/songs/songLogic'
import type { Api, PlaybackData, Song } from '@/lib/api'
import { PracticeEngine, type PracticeOptions, type PracticeTrack } from './engine/practiceEngine'
import { initialPractice } from './practiceLogic'
import { readPractice } from './practiceMemory'
import { usePracticePlayer } from './usePracticePlayer'

const SAMPLE_RATE = 44100
// 외부 제약: 앱 CSP(script-src 'self')가 signalsmith-stretch가 기본으로 만드는 blob: 워클릿 주소를 막는다.
createStretch.moduleUrl = stretchModuleUrl

async function decode(context: AudioContext, value: PlaybackData): Promise<PracticeTrack> {
  return { buffer: await context.decodeAudioData(value.data), gain: value.gain }
}

async function openEngine(api: Api, song: Song, options: PracticeOptions, signal: AbortSignal): Promise<PracticeEngine> {
  const context = new AudioContext({ sampleRate: SAMPLE_RATE })
  try {
    const method = song.export_defaults?.mr_method ?? 'stems'
    const [mr, vocals, notes] = await Promise.all([
      api.mixerTrack(song.id, 'mr', method, signal).then((value) => decode(context, value)),
      api.mixerTrack(song.id, 'vocals', method, signal).then((value) => decode(context, value)),
      hasNotes(song) ? api.getNotes(song.id, signal).then((result) => result.notes) : []
    ])
    signal.throwIfAborted()
    return await PracticeEngine.create(context, { mr, vocals, notes, guideDb: song.export_defaults?.guide_level_db ?? -6 }, { ...options })
  } catch (reason) {
    await context.close()
    throw reason
  }
}

export function usePractice(api: Api, song: Song, onEnd?: () => void) {
  return usePracticePlayer({
    id: song.id,
    source: api,
    onEnd,
    initial: () => initialPractice(song, readPractice(song.id)),
    open: (options, signal) => openEngine(api, song, options, signal)
  })
}
