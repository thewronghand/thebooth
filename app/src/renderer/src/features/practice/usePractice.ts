import { useRef, useState } from 'react'
import createStretch from 'signalsmith-stretch'
import stretchModuleUrl from 'signalsmith-stretch?url'
import { hasNotes } from '@/features/songs/songLogic'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Api, type PlaybackData, type Song } from '@/lib/api'
import { frameLoop } from '@/lib/scheduler'
import { clampSemitones, PracticeEngine, type PracticeOptions, type PracticeTrack } from './engine/practiceEngine'
import { initialPractice } from './practiceLogic'
import { readPractice, writePractice } from './practiceMemory'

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

export function usePractice(api: Api, song: Song) {
  const [options, setOptions] = useState(() => initialPractice(song, readPractice(song.id)))
  const [load, setLoad] = useState<'loading' | 'ready' | 'error'>('loading')
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [duration, setDuration] = useState(0)
  const [position, setPosition] = useState(0)
  const [playing, setPlaying] = useState(false)
  const engine = useRef<PracticeEngine | null>(null)
  const wanted = useRef(false)
  const scrubbing = useRef<{ resume: boolean } | null>(null)
  const clock = useRef({ get currentTime() { return engine.current?.currentTime ?? 0 } })
  const latest = useLatestRef({ song, options })

  useAbortableEffect((signal) => {
    void openEngine(api, latest.current.song, latest.current.options, signal).then((created) => {
      if (signal.aborted) { void created.close(); return }
      created.onEnd = () => { wanted.current = false; setPlaying(false); setPosition(created.duration) }
      engine.current = created
      setDuration(created.duration); setLoad('ready')
    }).catch((reason: unknown) => {
      if (signal.aborted) return
      setLoad('error'); setError(errorMessage(reason, '연습할 소리를 준비하지 못했습니다.'))
    })
    signal.addEventListener('abort', () => {
      const current = engine.current
      engine.current = null; wanted.current = false
      void current?.close()
    })
  }, [api, song.id, attempt, latest])
  useAbortableEffect((signal) => {
    if (playing) frameLoop(() => setPosition(clock.current.currentTime), signal)
  }, [playing])

  async function play(at: number): Promise<void> {
    const current = engine.current
    if (!current) return
    wanted.current = true
    try {
      await current.play(at)
      if (current.playing && engine.current === current) { setPlaying(true); setError(null) }
    } catch (reason) {
      wanted.current = false
      setError(errorMessage(reason, '오디오를 재생하지 못했습니다.'))
    }
  }
  function pause(): void {
    wanted.current = false
    if (scrubbing.current) scrubbing.current.resume = false
    setPlaying(false)
    if (engine.current) setPosition(engine.current.pause())
  }
  function toggle(): void { if (wanted.current) pause(); else void play(clock.current.currentTime) }
  function moveTo(time: number): void { engine.current?.seek(time); setPosition(clock.current.currentTime) }
  function beginSeek(): void {
    if (scrubbing.current) return
    const resume = wanted.current
    pause()
    scrubbing.current = { resume }
  }
  function endSeek(time: number): void {
    const resume = scrubbing.current?.resume
    scrubbing.current = null
    moveTo(time)
    if (resume) void play(time)
  }
  function change(patch: Partial<PracticeOptions>): void {
    const next = { ...options, ...patch }
    setOptions(next); writePractice(song.id, next)
    if (patch.semitones !== undefined) engine.current?.setSemitones(patch.semitones)
    if (patch.vocals !== undefined) engine.current?.setVocals(patch.vocals)
    if (patch.guide !== undefined) engine.current?.setGuide(patch.guide)
  }

  return {
    engine, clock, options, load, error, duration, position, playing,
    toggle, pause, beginSeek, moveSeek: moveTo, endSeek,
    restart: () => { void play(0) },
    shiftKey: (step: number) => change({ semitones: clampSemitones(options.semitones + step) }),
    toggleVocals: () => change({ vocals: !options.vocals }),
    toggleGuide: () => change({ guide: !options.guide }),
    retry: () => { setLoad('loading'); setError(null); setAttempt((value) => value + 1) }
  }
}
