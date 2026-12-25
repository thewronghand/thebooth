import { useCallback, useRef, useState, useSyncExternalStore, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { errorMessage, type Api, type MrMethod, type Song, type Variant } from '@/lib/api'
import { MixerEngine, type PlaybackClock } from './mixerEngine'
import type { SetMixerError } from './useMixerSettings'

export interface MixerSource { api: Api; song: Song; method: MrMethod; visible: boolean }
export interface Playhead {
  position: number; setPosition: Dispatch<SetStateAction<number>>
  playing: boolean; setPlaying: Dispatch<SetStateAction<boolean>>
  repeating: boolean; setRepeating: Dispatch<SetStateAction<boolean>>
}
export type KeyJob = { total: number; keep: Variant | null }

type FailureStore = { get: () => object | null; mark: (session: object) => void; subscribe: (listener: () => void) => () => void }

function createFailureStore(): FailureStore {
  let failed: object | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => failed,
    mark: (session) => { failed = session; for (const listener of listeners) listener() },
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
}

export function useMixerEngine({ api, song, method, visible }: MixerSource, { setPosition, playing, setPlaying, setRepeating }: Playhead, latest: RefObject<{ position: number }>, setError: SetMixerError) {
  const engine = useRef<MixerEngine | null>(null)
  const playingRef = useRef(playing)
  const callbacks = useRef({ setPosition, setPlaying, setRepeating })
  const guideRequestRef = useRef<AbortController | null>(null)
  const previewRequestRef = useRef<AbortController | null>(null)
  const keyRequestRef = useRef<AbortController | null>(null)
  const clock = useRef<PlaybackClock>({ get currentTime() { return engine.current?.currentTime ?? latest.current.position } })
  const [loadState, setLoad] = useState<'idle' | '1/2' | '2/2' | 'ready' | 'error'>(() => visible && song.status.separation === 'ready' ? '1/2' : 'idle')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [preview, setPreview] = useState<'idle' | 'loading' | 'playing'>('idle')
  const [loadedGuideKey, setLoadedGuideKey] = useState<string | null>(null)
  const [playKey, setPlayKey] = useState(0)
  const playKeyRef = useRef(0)
  const [keyJob, setKeyJob] = useState<KeyJob | null>(null)
  const revision = song.playback_revision ?? JSON.stringify(song.results?.separation ?? null)
  const guideRevision = song.guide_playback_revision !== undefined ? song.guide_playback_revision : song.status.notes === 'ready' && song.note_count !== 0 ? JSON.stringify(song.results?.notes ?? null) : null
  const [readyRevision, setReadyRevision] = useState<string | null>(() => song.status.separation === 'ready' ? revision : null)
  const [readyGuideRevision, setReadyGuideRevision] = useState<string | null>(() => guideRevision)
  const liveRevision = song.status.separation === 'ready' ? revision : null
  if (song.job?.kind !== 'make' && (readyRevision !== liveRevision || readyGuideRevision !== guideRevision)) {
    setReadyRevision(liveRevision)
    setReadyGuideRevision(guideRevision)
  }
  const [wasVisible, setWasVisible] = useState(visible)
  if (visible !== wasVisible) {
    setWasVisible(visible)
    if (!visible) { setPreview('idle'); setPlaying(false); setRepeating(false) }
  }
  const [session, setSession] = useState({ api, songId: song.id, visible, method, readyRevision, loadAttempt })
  if (session.api !== api || session.songId !== song.id || session.visible !== visible || session.method !== method || session.readyRevision !== readyRevision || session.loadAttempt !== loadAttempt) {
    setSession({ api, songId: song.id, visible, method, readyRevision, loadAttempt })
    setLoadedGuideKey(null); setError('original', null)
    if (visible && readyRevision !== null) { setLoad('1/2'); setError('load', null); setPlayKey(0); setKeyJob(null); setError('key', null) }
    else setLoad('idle')
  }
  const [failure] = useState(createFailureStore)
  const failed = useSyncExternalStore(failure.subscribe, failure.get) === session
  useAbortableEffect((signal) => {
    if (!visible || readyRevision === null) return
    const abort = new AbortController()
    let current: MixerEngine
    try { current = new MixerEngine() } catch { failure.mark(session); return }
    engine.current = current
    current.onEnd = (at, wasPreview) => {
      playingRef.current = false
      callbacks.current.setPosition(at); callbacks.current.setPlaying(false); callbacks.current.setRepeating(false)
      if (wasPreview) setPreview('idle')
    }
    playKeyRef.current = 0
    void (async () => {
      try {
        await current.loadTrack(api, song.id, 'mr', method, abort.signal)
        if (abort.signal.aborted) return
        setLoad('2/2')
        await current.loadTrack(api, song.id, 'vocals', method, abort.signal)
        if (!abort.signal.aborted) { current.seek(latest.current.position); setLoad('ready') }
      } catch (reason) { if (!abort.signal.aborted) { setLoad('error'); setError('load', errorMessage(reason, '믹서를 준비하지 못했습니다.')) } }
    })()
    const stopPlayback = callbacks.current
    signal.addEventListener('abort', () => {
      abort.abort(); guideRequestRef.current?.abort(); previewRequestRef.current?.abort(); keyRequestRef.current?.abort()
      if (engine.current === current) engine.current = null
      playingRef.current = false; stopPlayback.setPlaying(false); stopPlayback.setRepeating(false); setPreview('idle')
      void current.close()
    })
  }, [api, song.id, visible, method, readyRevision, loadAttempt, setError, latest, failure, session])

  const syncPosition = useCallback(() => callbacks.current.setPosition(clock.current.currentTime), [])
  const markGuideLoaded = useCallback((trackKey: string | null) => setLoadedGuideKey(trackKey), [])
  const switchKey = useCallback((total: number, guideTrackKey: string | null) => {
    setLoadedGuideKey(guideTrackKey)
    playKeyRef.current = total; setPlayKey(total)
  }, [])
  const finishKeyJob = useCallback((job: KeyJob) => setKeyJob((old) => old === job ? null : old), [])
  return {
    engine, clock, syncPosition, playingRef, session, failed, load: failed ? 'error' as const : loadState, readyRevision, readyGuideRevision,
    guideRequestRef, previewRequestRef, keyRequestRef, preview, setPreview, loadedGuideKey, markGuideLoaded, playKey, playKeyRef, keyJob, setKeyJob, switchKey, finishKeyJob,
    retry: () => setLoadAttempt((value) => value + 1)
  }
}

export type MixerSession = ReturnType<typeof useMixerEngine>
