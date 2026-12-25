import { useRef, useState, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import type { Api, Song } from '@/lib/api'
import { initialTasteStart } from './tasteSegment'

interface Options { audioRef: RefObject<HTMLAudioElement | null>; position: number; duration: number; beforePlay: () => void }

export function useTasteSource(api: Api, song: Song, { audioRef, position, duration, beforePlay }: Options) {
  const [metaDuration, setMetaDuration] = useState(0)
  const songDuration = duration > 0 ? duration : metaDuration
  const [sourcePosition, setSourcePosition] = useState(() => initialTasteStart(position, duration))
  const [sourcePlaying, setSourcePlaying] = useState(false)
  const [sourceError, setSourceError] = useState<string | null>(null)
  const [sourceFailed, setSourceFailed] = useState(false)
  const sourceRequested = useRef(false)
  const sourceScrub = useRef<{ resume: boolean } | null>(null)
  const touched = useRef(false)
  const initialPosition = useRef(position)
  useAbortableEffect((signal) => {
    if (typeof Audio === 'undefined') return
    const element = new Audio()
    element.preload = 'metadata'
    let metadataLoaded = false
    element.onloadedmetadata = () => {
      metadataLoaded = true
      setSourceFailed(false)
      if (!Number.isFinite(element.duration) || element.duration <= 0) return
      setMetaDuration(element.duration)
      if (!touched.current) setSourcePosition(initialTasteStart(initialPosition.current, element.duration))
    }
    element.ontimeupdate = () => { if (!sourceScrub.current) setSourcePosition(element.currentTime) }
    element.onplay = () => setSourcePlaying(true)
    element.onplaying = () => setSourceFailed(false)
    element.onpause = () => { sourceRequested.current = false; setSourcePlaying(false) }
    element.onended = () => { sourceRequested.current = false; setSourcePlaying(false) }
    element.onerror = () => {
      // 외부 제약: Chromium은 재생 중 연결이 깨지면 pause 없이 paused=false인 채 error만 낸다.
      const wanted = sourceRequested.current || !element.paused
      sourceRequested.current = false
      setSourcePlaying(false)
      if (!metadataLoaded) setSourceFailed(true)
      else if (wanted) setSourceError('원곡을 재생하지 못했습니다.')
    }
    element.src = api.audioUrl(song.id, 'mix')
    audioRef.current = element
    signal.addEventListener('abort', () => {
      element.onloadedmetadata = null; element.ontimeupdate = null; element.onplay = null; element.onplaying = null; element.onpause = null; element.onended = null; element.onerror = null
      element.pause(); element.removeAttribute('src'); element.load()
      audioRef.current = null
    })
  }, [audioRef, api, song.id])

  function play(): void {
    const element = audioRef.current
    if (!element) return
    touched.current = true
    setSourceError(null)
    beforePlay()
    sourceRequested.current = true
    // 외부 제약: 오류로 멈춘 미디어 요소는 load()로 다시 읽어야 재생된다.
    if (element.error) element.load()
    if (Math.abs(element.currentTime - sourcePosition) > 0.25) element.currentTime = sourcePosition
    void Promise.resolve(element.play()).catch(() => setSourceError('원곡을 재생하지 못했습니다.'))
  }
  function beginSeek(): void {
    touched.current = true
    const element = audioRef.current
    sourceScrub.current = { resume: Boolean(element && !element.paused) }
    element?.pause()
  }
  function endSeek(time: number): void {
    const resume = sourceScrub.current?.resume ?? false
    sourceScrub.current = null
    setSourcePosition(time)
    if (audioRef.current) audioRef.current.currentTime = time
    if (resume) play()
  }
  function moveSeek(time: number): void { touched.current = true; setSourcePosition(time) }
  return {
    position: sourcePosition, duration: songDuration, playing: sourcePlaying, failed: sourceFailed, error: sourceError,
    play, pause: () => audioRef.current?.pause(), beginSeek, moveSeek, endSeek
  }
}

export type TasteSource = ReturnType<typeof useTasteSource>
