import { useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage } from '@/lib/api'
import { frameLoop } from '@/lib/scheduler'
import { clampSemitones, type PracticeEngine, type PracticeOptions } from './engine/practiceEngine'
import { writePractice } from './practiceMemory'

export interface PracticeSong {
  id: string
  source: unknown
  initial: () => PracticeOptions
  onReady?: () => void
  onEnd?: () => void
  open: (options: PracticeOptions, signal: AbortSignal) => Promise<PracticeEngine>
}

export function usePracticePlayer(song: PracticeSong) {
  const [options, setOptions] = useState(song.initial)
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
    void latest.current.song.open(latest.current.options, signal).then((created) => {
      if (signal.aborted) { void created.close(); return }
      created.onEnd = () => { wanted.current = false; setPlaying(false); setPosition(created.duration); latest.current.song.onEnd?.() }
      engine.current = created
      setDuration(created.duration); setLoad('ready')
      latest.current.song.onReady?.()
    }).catch((reason: unknown) => {
      if (signal.aborted) return
      setLoad('error'); setError(errorMessage(reason, '연습할 소리를 준비하지 못했습니다.'))
    })
    signal.addEventListener('abort', () => {
      const current = engine.current
      engine.current = null; wanted.current = false
      void current?.close()
    })
  }, [song.source, song.id, attempt, latest])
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
    play: () => { void play(clock.current.currentTime) },
    toggle, pause, beginSeek, moveSeek: moveTo, endSeek, seeking: () => scrubbing.current !== null,
    restart: () => { void play(0) },
    shiftKey: (step: number) => change({ semitones: clampSemitones(options.semitones + step) }),
    toggleVocals: () => change({ vocals: !options.vocals }),
    toggleGuide: () => change({ guide: !options.guide }),
    retry: () => { setLoad('loading'); setError(null); setAttempt((value) => value + 1) }
  }
}
