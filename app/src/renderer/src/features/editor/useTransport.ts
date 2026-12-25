import { useRef, useState } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { errorMessage } from '@/lib/api'
import { frameLoop } from '@/lib/scheduler'
import type { MixerSession, MixerSource, Playhead } from './useMixerEngine'
import type { SetMixerError } from './useMixerSettings'

interface Range { block: { show: number; hide: number } | undefined; duration: number }

export function useTransport({ visible }: MixerSource, { engine, clock, syncPosition, playingRef, previewRequestRef, load, preview, setPreview }: MixerSession, { playing, setPosition, setPlaying, repeating, setRepeating }: Playhead, { block, duration }: Range, reduction: number | null, setError: SetMixerError) {
  const scrubbing = useRef<{ resume: boolean } | null>(null)
  const resuming = useRef<object | null>(null)
  const loopEnd = block ? Math.min(block.hide, duration > 0 ? duration : Infinity) : undefined
  useApplyEffect(() => {
    if (visible) return
    scrubbing.current = null
    playingRef.current = false
  }, [visible, playingRef])
  useAbortableEffect((signal) => {
    if (!playing || !visible) return
    frameLoop(syncPosition, signal)
  }, [playing, visible, syncPosition])
  const loopShow = block?.show; const loopHide = loopEnd
  const [loopDropped, setLoopDropped] = useState(0)
  if (repeating && preview === 'idle' && (loopShow === undefined || loopHide === undefined || loopHide <= loopShow)) {
    setRepeating(false); setLoopDropped((value) => value + 1)
  }
  useApplyEffect(() => { if (loopDropped > 0) engine.current?.setLoop(null) }, [engine, loopDropped])
  useApplyEffect(() => {
    if (!repeating || preview !== 'idle' || !playing || loopShow === undefined || loopHide === undefined || loopHide <= loopShow) return
    const current = engine.current
    if (current?.playing) current.setLoop([loopShow, loopHide])
  }, [engine, repeating, playing, preview, loopShow, loopHide])

  async function start(at: number, loop: [number, number] | null = null): Promise<void> {
    if (previewRequestRef.current) {
      previewRequestRef.current.abort(); previewRequestRef.current = null; engine.current?.pause(); setPreview('idle')
    }
    try {
      const current = engine.current
      if (!current || load !== 'ready' || reduction === null) return
      await current.play(at, loop)
      if (engine.current === current && current.playing) { playingRef.current = true; setPlaying(true) }
      setError('playback', null)
    } catch (reason) {
      playingRef.current = false; setPlaying(false); setError('playback', errorMessage(reason, '오디오를 재생하지 못했습니다.'))
    }
  }
  function pause(): number {
    previewRequestRef.current?.abort()
    const time = clock.current.currentTime
    engine.current?.pause()
    if (preview !== 'idle') setPreview('idle')
    playingRef.current = false; setPosition(time); setPlaying(false)
    return time
  }
  async function playAll(): Promise<void> {
    if (playing && !repeating) { pause(); return }
    setRepeating(false); await start(clock.current.currentTime)
  }
  async function repeat(): Promise<void> {
    if (!block || loopEnd === undefined || loopEnd <= block.show) return
    if (repeating) { setRepeating(false); pause(); return }
    pause(); setPosition(block.show); setRepeating(true)
    await start(block.show, [block.show, loopEnd ?? block.hide])
  }
  function seek(at: number): void {
    const wasPlaying = playing
    if (preview !== 'idle') { pause(); setPreview('idle'); setRepeating(false) }
    if (wasPlaying && repeating && block && loopEnd !== undefined && (at < block.show || at >= loopEnd)) at = block.show
    if (engine.current) {
      engine.current.pause()
      engine.current.seek(at)
      if (wasPlaying && preview === 'idle') void start(at, repeating && block && loopEnd !== undefined ? [block.show, loopEnd] : null)
    }
    setPosition(at)
  }
  function beginScrub(): void {
    if (scrubbing.current) return
    const wasPlaying = playingRef.current || resuming.current !== null
    const resume = wasPlaying && preview === 'idle'
    if (preview !== 'idle') setRepeating(false)
    if (wasPlaying || preview !== 'idle') pause()
    scrubbing.current = { resume }
  }
  function moveClock(at: number): number {
    const time = Math.max(0, Math.min(at, duration > 0 ? duration : at))
    engine.current?.seek(time)
    setPosition(time)
    return time
  }
  function scrubTo(at: number): void { if (scrubbing.current) moveClock(at); else seek(at) }
  async function endScrub(at: number): Promise<void> {
    const state = scrubbing.current
    if (!state) return
    scrubbing.current = null
    const loop = repeating && block && loopEnd !== undefined && loopEnd > block.show ? [block.show, loopEnd] as [number, number] : null
    const time = moveClock(state.resume && loop && (at < loop[0] || at >= loop[1]) ? loop[0] : at)
    if (!state.resume) return
    const token = {}
    resuming.current = token
    try { await start(time, loop) } finally { if (resuming.current === token) resuming.current = null }
  }
  return { pause, playAll, repeat, seek, beginScrub, scrubTo, endScrub }
}
