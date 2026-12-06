import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { totalSemitones } from '@/features/songs/songLogic'
import { errorMessage, type Api, type Gender, type Song, type Variant } from '@/lib/api'
import { MixerEngine, type PlaybackClock, type TrackControls, type TrackName } from './mixerEngine'

type Controls = Record<TrackName, TrackControls>
export type MixerErrorKind = 'load' | 'peak' | 'preview' | 'guide' | 'save' | 'mixerSave' | 'playback' | 'key'
type Props = {
  api: Api; song: Song; visible: boolean
  position: number; duration: number; setPosition: Dispatch<SetStateAction<number>>
  playing: boolean; setPlaying: Dispatch<SetStateAction<boolean>>
  repeating: boolean; setRepeating: Dispatch<SetStateAction<boolean>>
  block: { show: number; hide: number } | undefined
  onSaved: (song: Song) => void
}

function initialControls(db: number, guide: boolean): Controls {
  return {
    mr: { db: 0, muted: false, solo: false, enabled: true },
    vocals: { db: 0, muted: false, solo: false, enabled: true },
    guide: { db, muted: false, solo: false, enabled: guide }
  }
}

// 가이드 켜기와 믹서 키(서버가 내보내기 키 목록의 첫 항목으로 병합한다)
type MixerPatch = { guide?: boolean; mixer_key?: Variant }

export function useMixer({ api, song, visible, position, duration, setPosition, playing, setPlaying, repeating, setRepeating, block, onSaved }: Props) {
  const audio = useRef<HTMLAudioElement>(null)
  const engine = useRef<MixerEngine | null>(null)
  const modeRef = useRef<'mix' | 'original'>('mix')
  const positionRef = useRef(position)
  const playingRef = useRef(playing)
  const savedRef = useRef(onSaved)
  const callbacks = useRef({ setPosition, setPlaying, setRepeating })
  const previewRequest = useRef<AbortController | null>(null)
  const scrubbing = useRef<{ resume: boolean } | null>(null)
  const resuming = useRef<object | null>(null)
  const startSequence = useRef(0)
  const guideRequest = useRef<AbortController | null>(null)
  const loadedGuideRevision = useRef<string | null>(null)
  const guideSaved = useRef(song.export_defaults?.guide_level_db ?? -6)
  const guideDraft = useRef(song.export_defaults?.guide_level_db ?? -6)
  const guidePending = useRef(0)
  const guideTimer = useRef<number | null>(null)
  const guideQueue = useRef(Promise.resolve())
  const [mode, setMode] = useState<'mix' | 'original'>('mix')
  const [controls, setControls] = useState<Controls>(() => initialControls(song.export_defaults?.guide_level_db ?? -6, song.export_defaults?.guide ?? false))
  // 가이드 켜기·키 저장: 대기 중인 저장이 있으면 곡 응답으로 화면 값을 덮지 않는다
  const mixerPending = useRef(0)
  const failedMixer = useRef<MixerPatch | null>(null)
  const controlsRef = useRef(controls)
  const guideDirty = useRef(false)
  const [load, setLoad] = useState<'idle' | '1/2' | '2/2' | 'ready' | 'error'>(() => visible && song.status.separation === 'ready' ? '1/2' : 'idle')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [peakAttempt, setPeakAttempt] = useState(0)
  const [guideAttempt, setGuideAttempt] = useState(0)
  const [guideLoading, setGuideLoading] = useState(false)
  const [guideSaving, setGuideSaving] = useState(false)
  const [reduction, setReduction] = useState<number | null>(null)
  const [errors, setErrors] = useState<Record<MixerErrorKind, string | null>>({ load: null, peak: null, preview: null, guide: null, save: null, mixerSave: null, playback: null, key: null })
  const setError = useCallback((kind: MixerErrorKind, message: string | null) => setErrors((old) => old[kind] === message ? old : { ...old, [kind]: message }), [])
  const [key, setKeyState] = useState(() => song.export_defaults?.variants?.[0]?.key ?? 0)
  const [gender, setGenderState] = useState<Gender>(() => song.export_defaults?.variants?.[0]?.gender ?? null)
  const [preview, setPreview] = useState<'idle' | 'loading' | 'playing'>('idle')
  // 편집기 재생에 실제로 쓰는 최종 키(곡 전체를 그 키로 만든 트랙). 고른 키(key·gender)와 다를 수 있다.
  const [playKey, setPlayKey] = useState(0)
  const playKeyRef = useRef(0)
  const [keyLoading, setKeyLoading] = useState<number | null>(null)
  const keyRequest = useRef<AbortController | null>(null)
  const lastKeyRequest = useRef(0)
  // 사이드카에 곡 전체가 만들어져 있어 바로 바꿔 들을 수 있는 키
  const [readyKeys, setReadyKeys] = useState<number[]>([])
  const [keysAttempt, setKeysAttempt] = useState(0)
  const autoKey = useRef(false)
  const applyKeyRef = useRef<(total: number) => Promise<boolean>>(async () => false)
  const method = song.export_defaults?.mr_method ?? 'stems'
  const revision = song.playback_revision ?? JSON.stringify(song.results?.separation ?? null)
  const guideRevision = song.guide_playback_revision !== undefined ? song.guide_playback_revision : song.status.notes === 'ready' && song.note_count !== 0 ? JSON.stringify(song.results?.notes ?? null) : null
  const [readyRevision, setReadyRevision] = useState<string | null>(() => song.status.separation === 'ready' ? revision : null)
  const [readyGuideRevision, setReadyGuideRevision] = useState<string | null>(() => guideRevision)
  const clock = useRef<PlaybackClock>({ get currentTime() {
    if (modeRef.current === 'original') return audio.current?.currentTime ?? positionRef.current
    return engine.current?.currentTime ?? positionRef.current
  } })
  useEffect(() => { positionRef.current = position; playingRef.current = playing; savedRef.current = onSaved; controlsRef.current = controls })
  const liveRevision = song.status.separation === 'ready' ? revision : null
  // 만들기 종료 후에는 작업 결과와 관계없이 실제 결과 교체를 반영한다.
  if (song.job?.kind !== 'make' && (readyRevision !== liveRevision || readyGuideRevision !== guideRevision)) {
    setReadyRevision(liveRevision)
    setReadyGuideRevision(guideRevision)
  }
  const [wasVisible, setWasVisible] = useState(visible)
  if (visible !== wasVisible) {
    setWasVisible(visible)
    // 다음에 편집기를 열 때는 트랙 조작을 기본값으로 시작한다.
    // 다시 열 때는 저장된 값으로 시작하므로 이전 저장 실패를 다시 시도하지 않는다.
    if (!visible) { setMode('mix'); setControls(initialControls(controls.guide.db, song.export_defaults?.guide ?? false)); setPreview('idle'); setError('mixerSave', null) }
  }
  const [loadSession, setLoadSession] = useState({ api, songId: song.id, visible, method, readyRevision, loadAttempt })
  if (loadSession.api !== api || loadSession.songId !== song.id || loadSession.visible !== visible || loadSession.method !== method || loadSession.readyRevision !== readyRevision || loadSession.loadAttempt !== loadAttempt) {
    setLoadSession({ api, songId: song.id, visible, method, readyRevision, loadAttempt })
    if (visible && readyRevision !== null) { setLoad('1/2'); setError('load', null); setPlayKey(0); setKeyLoading(null); setError('key', null) }
    else setLoad('idle')
  }
  const loopEnd = block ? Math.min(block.hide, duration > 0 ? duration : Infinity) : undefined
  useEffect(() => {
    if (visible) return
    scrubbing.current = null
    audio.current?.pause()
    modeRef.current = 'mix'
    failedMixer.current = null
    callbacks.current.setPlaying(false); callbacks.current.setRepeating(false)
  }, [visible])
  useEffect(() => {
    if (!visible || readyRevision === null) return
    const abort = new AbortController()
    let current: MixerEngine
    try { current = new MixerEngine() } catch { setLoad('error'); setError('load', '믹서를 준비하지 못했습니다.'); return }
    engine.current = current
    loadedGuideRevision.current = null
    current.onEnd = (at, wasPreview) => {
      playingRef.current = false
      callbacks.current.setPosition(at); callbacks.current.setPlaying(false); callbacks.current.setRepeating(false)
      if (wasPreview) { setPreview('idle'); modeRef.current = 'mix'; setMode('mix') }
    }
    playKeyRef.current = 0; autoKey.current = false
    void (async () => {
      try {
        await current.loadTrack(api, song.id, 'mr', method, abort.signal)
        if (abort.signal.aborted) return
        setLoad('2/2')
        await current.loadTrack(api, song.id, 'vocals', method, abort.signal)
        if (!abort.signal.aborted) { current.seek(positionRef.current); setLoad('ready') }
      } catch (reason) { if (!abort.signal.aborted) { setLoad('error'); setError('load', errorMessage(reason, '믹서를 준비하지 못했습니다.')) } }
    })()
    const player = audio.current
    const stopPlayback = callbacks.current
    return () => {
      abort.abort(); guideRequest.current?.abort(); previewRequest.current?.abort(); keyRequest.current?.abort()
      if (engine.current === current) engine.current = null
      player?.pause(); stopPlayback.setPlaying(false); stopPlayback.setRepeating(false); setPreview('idle')
      void current.close()
    }
  }, [api, song.id, visible, method, readyRevision, loadAttempt, setError])
  useEffect(() => { engine.current?.setControls(controls) }, [controls, load])
  // 음표가 사라지면 켜져 있던 가이드 상태를 실제 트랙과 맞춘다.
  // 저장된 켜기 값은 그대로 둔다 — 다시 만들어 음표가 생기면 돌아오고, 그 전에 내보내면 내보내기 화면이 음표가 필요하다고 알린다.
  if (load === 'ready' && readyGuideRevision === null && controls.guide.enabled) setControls((old) => ({ ...old, guide: { ...old.guide, enabled: false } }))
  // 가이드도 재생 키에 맞춘 트랙을 쓴다
  const guideTrackKey = readyGuideRevision === null ? null : `${readyGuideRevision}@${playKey}`
  useEffect(() => {
    const current = engine.current
    if (!current || load !== 'ready' || !current.hasTrack('mr') || !current.hasTrack('vocals')) return
    if (readyGuideRevision === null) {
      current.removeTrack('guide'); loadedGuideRevision.current = null
      return
    }
    if (loadedGuideRevision.current === guideTrackKey || keyLoading !== null) return
    current.removeTrack('guide'); loadedGuideRevision.current = null
    if (!controls.guide.enabled) return
    const abort = new AbortController()
    guideRequest.current?.abort(); guideRequest.current = abort
    setGuideLoading(true)
    void current.loadTrack(api, song.id, 'guide', method, abort.signal, playKeyRef.current)
      .then(() => { if (!abort.signal.aborted && engine.current === current) { loadedGuideRevision.current = guideTrackKey; setError('guide', null) } })
      .catch((reason: unknown) => { if (!abort.signal.aborted) setError('guide', errorMessage(reason, '가이드를 불러오지 못했습니다.')) })
      .finally(() => { if (guideRequest.current === abort) { guideRequest.current = null; setGuideLoading(false) } })
    return () => { abort.abort() }
  }, [api, song.id, method, load, readyGuideRevision, guideTrackKey, keyLoading, controls.guide.enabled, guideAttempt, setError])
  useEffect(() => { if (reduction !== null) engine.current?.setReduction(reduction) }, [reduction, load])
  const peakDb = controls.guide.enabled ? controls.guide.db : -6
  const peakGuideRevision = controls.guide.enabled ? readyGuideRevision : null
  useEffect(() => {
    if (!visible || readyRevision === null) return
    const abort = new AbortController()
    const timer = window.setTimeout(() => {
      void api.previewPeak(song.id, method, controls.guide.enabled, peakDb, abort.signal, playKey)
        .then((result) => { if (!abort.signal.aborted) { setReduction(result.reduction_db); setError('peak', null) } })
        .catch((reason: unknown) => { if (!abort.signal.aborted) { setReduction(null); setError('peak', errorMessage(reason, '내보내기 음량을 계산하지 못했습니다.')) } })
    }, 250)
    return () => { window.clearTimeout(timer); abort.abort() }
  }, [api, song.id, readyRevision, peakGuideRevision, visible, method, controls.guide.enabled, peakDb, peakAttempt, playKey, setError])
  // 이미 만들어 둔 키 목록. 처음 열 때 저장된 키가 만들어져 있으면 그 키로 바로 듣는다.
  useEffect(() => {
    if (!visible || load !== 'ready') return
    const abort = new AbortController()
    void Promise.resolve().then(() => api.playbackKeys(song.id, method, abort.signal))
      .then((result) => { if (!abort.signal.aborted) setReadyKeys(result.semitones.filter((value) => Number.isInteger(value))) })
      .catch(() => { if (!abort.signal.aborted) setReadyKeys([]) })
    return () => { abort.abort() }
  }, [api, song.id, method, visible, load, readyRevision, keysAttempt])
  const savedTotal = totalSemitones({ key: song.export_defaults?.variants?.[0]?.key ?? 0, gender: song.export_defaults?.variants?.[0]?.gender ?? null })
  // 미리듣기·가이드 로딩 중이라 시작하지 못했으면 그 조건이 풀릴 때(preview·guideLoading 변화) 다시 시도한다.
  useEffect(() => {
    if (autoKey.current || load !== 'ready' || savedTotal === 0 || !readyKeys.includes(savedTotal)) return
    autoKey.current = true
    void applyKeyRef.current(savedTotal).then((started) => { if (!started) autoKey.current = false })
  }, [load, readyKeys, savedTotal, preview, guideLoading])
  useEffect(() => {
    if (!playing || !visible) return
    let frame = 0
    const tick = () => {
      const time = clock.current.currentTime
      if (modeRef.current === 'original' && repeating && block && loopEnd !== undefined && time >= loopEnd && audio.current) audio.current.currentTime = block.show
      callbacks.current.setPosition(clock.current.currentTime)
      if (!document.hidden) frame = window.requestAnimationFrame(tick)
    }
    const visibility = () => { window.cancelAnimationFrame(frame); if (!document.hidden) frame = window.requestAnimationFrame(tick) }
    if (!document.hidden) frame = window.requestAnimationFrame(tick)
    document.addEventListener('visibilitychange', visibility)
    return () => { window.cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', visibility) }
  }, [playing, repeating, block, loopEnd, visible])
  const loopShow = block?.show; const loopHide = loopEnd
  useEffect(() => {
    if (!repeating || preview !== 'idle') return
    if (loopShow === undefined || loopHide === undefined || loopHide <= loopShow) {
      if (playing && mode === 'mix') engine.current?.setLoop(null)
      callbacks.current.setRepeating(false)
      return
    }
    if (!playing) return
    const loop: [number, number] = [loopShow, loopHide]
    if (loop[1] <= loop[0]) return
    if (mode === 'mix') {
      const current = engine.current
      if (current?.playing) callbacks.current.setPosition(current.setLoop(loop))
    } else {
      const player = audio.current
      if (player && (player.currentTime < loop[0] || player.currentTime >= loop[1])) {
        player.currentTime = loop[0]; callbacks.current.setPosition(loop[0])
      }
    }
  }, [repeating, playing, mode, preview, loopShow, loopHide])
  useEffect(() => {
    const db = song.export_defaults?.guide_level_db ?? -6
    if (guideDirty.current) return
    guideSaved.current = db
    guideDraft.current = db
    // 다른 화면에서 저장된 내보내기 설정을 반영한다.
    setControls((old) => old.guide.db === db ? old : { ...old, guide: { ...old.guide, db } })
  }, [song.id, song.export_defaults?.guide_level_db])
  const savedGuide = song.export_defaults?.guide ?? false
  const savedKey = song.export_defaults?.variants?.[0]?.key ?? 0
  const savedGender = song.export_defaults?.variants?.[0]?.gender ?? null
  useEffect(() => {
    if (mixerPending.current) return
    // 내보내기 화면에서 내보낸 값 등 다른 곳에서 저장된 가이드 켜기·키를 반영한다.
    setControls((old) => old.guide.enabled === savedGuide ? old : { ...old, guide: { ...old.guide, enabled: savedGuide } })
    setKeyState(savedKey); setGenderState(savedGender)
  }, [song.id, savedGuide, savedKey, savedGender])

  function saveMixer(patch: MixerPatch): void {
    mixerPending.current += 1
    setGuideSaving(true)
    guideQueue.current = guideQueue.current.then(async () => {
      try {
        const updated = await api.updateSong(song.id, { ...(patch.guide === undefined ? {} : { export_defaults: { guide: patch.guide } }), ...(patch.mixer_key ? { mixer_key: patch.mixer_key } : {}) })
        // 이번에 저장한 항목만 실패 기록에서 지운다(다른 항목의 실패는 다시 시도할 수 있게 남긴다)
        const left = { ...failedMixer.current }
        for (const name of Object.keys(patch) as (keyof MixerPatch)[]) delete left[name]
        failedMixer.current = Object.keys(left).length ? left : null
        if (!failedMixer.current) setError('mixerSave', null)
        if (mixerPending.current === 1) savedRef.current(updated)
      } catch (reason) {
        failedMixer.current = { ...failedMixer.current, ...patch }
        setError('mixerSave', errorMessage(reason, '가이드 켜기·키를 저장하지 못했습니다.'))
      } finally {
        mixerPending.current -= 1
        if (!mixerPending.current && !guidePending.current && !guideDirty.current) setGuideSaving(false)
      }
    })
  }
  function saveKey(next: { key: number; gender: Gender }): void {
    // 최종 키가 범위를 벗어나면 저장하지 않는다(믹서가 경고를 보인다).
    if (Math.abs(totalSemitones(next)) > 12) return
    saveMixer({ mixer_key: { key: next.key, gender: next.gender } })
  }
  function setKey(update: number | ((value: number) => number)): void {
    const next = typeof update === 'function' ? update(key) : update
    if (next === key) return
    setKeyState(next); saveKey({ key: next, gender })
  }
  function setGender(next: Gender): void {
    if (next === gender) return
    setGenderState(next); saveKey({ key, gender: next })
  }

  function setTrack(name: TrackName, patch: Partial<TrackControls>): void {
    if (name === 'guide' && patch.db !== undefined) {
      guideDirty.current = true; guideDraft.current = patch.db; setGuideSaving(true)
      if (guideTimer.current !== null) window.clearTimeout(guideTimer.current)
      const db = patch.db
      guideTimer.current = window.setTimeout(() => { guideTimer.current = null; commitGuide(db) }, 600)
    }
    setControls((old) => ({ ...old, [name]: { ...old[name], ...patch } }))
  }
  function commitGuide(db: number): void {
    if (guideTimer.current !== null) { window.clearTimeout(guideTimer.current); guideTimer.current = null }
    if (guideSaved.current === db) { guideDirty.current = false; if (!guidePending.current && !mixerPending.current) setGuideSaving(false); return }
    guideSaved.current = db
    setGuideSaving(true)
    guidePending.current += 1
    guideQueue.current = guideQueue.current.then(async () => {
      try {
        const updated = await api.updateSong(song.id, { export_defaults: { guide_level_db: db } })
        if (guideSaved.current === db && guidePending.current === 1) {
          if (guideDraft.current === db) { guideDirty.current = false; if (!mixerPending.current) setGuideSaving(false) }
          savedRef.current(updated)
        }
        setError('save', null)
      }
      catch (reason) { if (guideSaved.current === db && guidePending.current === 1) guideSaved.current = NaN; setError('save', errorMessage(reason, '가이드 음량을 저장하지 못했습니다.')) }
      finally {
        guidePending.current -= 1
        if (Number.isNaN(guideSaved.current) && guideDraft.current === db && !mixerPending.current) setGuideSaving(false)
      }
    })
  }
  async function toggleGuide(): Promise<void> {
    if (controls.guide.enabled) { guideRequest.current?.abort(); setTrack('guide', { enabled: false }); saveMixer({ guide: false }); return }
    if (song.status.notes !== 'ready' || song.note_count === 0 || readyGuideRevision === null || load !== 'ready') return
    const current = engine.current
    if (!current) return
    if (keyLoading !== null) return
    if (!current.hasTrack('guide') || loadedGuideRevision.current !== guideTrackKey) {
      const abort = new AbortController(); guideRequest.current = abort; setGuideLoading(true)
      try {
        await current.loadTrack(api, song.id, 'guide', method, abort.signal, playKeyRef.current)
        if (abort.signal.aborted || engine.current !== current) return
        loadedGuideRevision.current = guideTrackKey
      } catch (reason) { if (!abort.signal.aborted) setError('guide', errorMessage(reason, '가이드를 불러오지 못했습니다.')); return }
      finally { if (guideRequest.current === abort) { guideRequest.current = null; setGuideLoading(false) } }
    }
    setTrack('guide', { enabled: true }); setError('guide', null); saveMixer({ guide: true })
  }
  async function start(at: number, loop: [number, number] | null = null): Promise<void> {
    if (previewRequest.current) {
      previewRequest.current.abort(); previewRequest.current = null; engine.current?.pause(); setPreview('idle')
    }
    const sequence = ++startSequence.current
    try {
      if (modeRef.current === 'original') {
        const player = audio.current
        if (!player) return
        player.currentTime = at; await player.play()
        // 재생을 기다리는 사이 탐색 바 끌기가 시작됐으면 소리를 내지 않는다.
        if (modeRef.current === 'original' && !scrubbing.current) { playingRef.current = true; setPlaying(true) }
        else player.pause()
      } else {
        if (!engine.current || load !== 'ready' || reduction === null) return
        const current = engine.current
        await current.play(at, loop)
        if (engine.current === current && modeRef.current === 'mix' && current.playing) { playingRef.current = true; setPlaying(true) }
      }
      setError('playback', null)
    } catch (reason) {
      // 뒤에 시작한 재생이 있거나 끄는 중이면 앞선 재생의 거부(늦게 오는 AbortError 포함)는 무시한다.
      if (sequence !== startSequence.current || scrubbing.current) return
      setPlaying(false); setError('playback', errorMessage(reason, '오디오를 재생하지 못했습니다.'))
    }
  }
  function pause(): number {
    previewRequest.current?.abort()
    const time = clock.current.currentTime
    if (modeRef.current === 'original') audio.current?.pause()
    else engine.current?.pause()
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
    if (modeRef.current === 'original' && audio.current) audio.current.currentTime = at
    else if (engine.current) {
      engine.current.pause()
      // 멈춘 엔진의 시계도 탐색 위치로 바꾼다.
      engine.current.seek(at)
      if (wasPlaying && preview === 'idle') void start(at, repeating && block && loopEnd !== undefined ? [block.show, loopEnd] : null)
    }
    setPosition(at)
  }
  // 탐색 바 끌기: 소리를 멈추고 시계만 옮기다가 놓을 때 재생 중이었으면 이어 재생한다.
  function beginScrub(): void {
    if (scrubbing.current) return
    // 앞선 끌기를 놓은 뒤 이어 재생을 시작하는 중이면 재생 중으로 본다(같은 틱에 다시 누른 경우).
    const wasPlaying = playingRef.current || resuming.current !== null
    const resume = wasPlaying && preview === 'idle'
    if (preview !== 'idle') setRepeating(false)
    if (wasPlaying || preview !== 'idle') pause()
    scrubbing.current = { resume }
  }
  function moveClock(at: number): number {
    const time = Math.max(0, Math.min(at, duration > 0 ? duration : at))
    if (modeRef.current === 'original' && audio.current) audio.current.currentTime = time
    else engine.current?.seek(time)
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
    // 이어 재생이 겹쳐도 가장 나중 것만 '시작 중'으로 남도록 토큰으로 표시한다.
    const token = {}
    resuming.current = token
    try { await start(time, loop) } finally { if (resuming.current === token) resuming.current = null }
  }
  async function selectMode(next: 'mix' | 'original'): Promise<void> {
    if (next === modeRef.current && preview === 'idle') return
    if (next === 'mix' && (load !== 'ready' || reduction === null)) return
    const wasPlaying = playingRef.current
    let time = pause(); modeRef.current = next; setMode(next)
    if (wasPlaying && repeating && block && loopEnd !== undefined && (time < block.show || time >= loopEnd)) time = block.show
    if (next === 'mix') engine.current?.seek(time)
    else if (audio.current) audio.current.currentTime = time
    setPosition(time)
    if (wasPlaying) await start(time, repeating && block && loopEnd !== undefined ? [block.show, loopEnd] : null)
  }
  async function hearKey(): Promise<void> {
    const current = engine.current; const total = totalSemitones({ key, gender })
    if (!current || load !== 'ready' || reduction === null || total === playKey || Math.abs(total) > 12 || preview !== 'idle' || keyLoading !== null) return
    const time = pause()
    if (time >= current.duration) { setError('preview', '곡 끝에서는 재생 위치를 옮긴 뒤 미리 들어 주세요.'); return }
    const activation = current.activate()
    modeRef.current = 'mix'; setMode('mix'); current.seek(time); setRepeating(false); setPreview('loading'); setError('preview', null)
    const abort = new AbortController(); previewRequest.current = abort
    try {
      await activation
      const anySolo = Object.values(controls).some((track) => track.enabled && track.solo)
      const guideAudible = controls.guide.enabled && !controls.guide.muted && (!anySolo || controls.guide.solo)
      const data = await current.loadPreview(api, song.id, { semitones: key, gender, start: time, duration: 20, mr_method: method, guide: guideAudible, peak_guide: controls.guide.enabled, guide_db: controls.guide.db }, abort.signal)
      if (abort.signal.aborted || engine.current !== current) return
      await current.playPreview(data, time)
      if (!abort.signal.aborted && current.playing) { playingRef.current = true; setPosition(time); setPreview('playing'); setPlaying(true) }
    } catch (reason) { if (!abort.signal.aborted) { setPreview('idle'); setError('preview', errorMessage(reason, '키 미리듣기를 만들지 못했습니다.')) } }
    finally { if (previewRequest.current === abort) previewRequest.current = null }
  }
  /**
   * 곡 전체를 최종 키 total로 바꿔 편집기 재생에 쓴다. 처음 만드는 키는 시간이 걸리고, 만든 결과는 내보내기에서도 다시 쓴다.
   * 지금 시작할 수 없어(미리듣기·가이드 로딩 중 등) 아무것도 안 했으면 false를 돌려준다.
   */
  async function applyKey(total: number): Promise<boolean> {
    const current = engine.current
    lastKeyRequest.current = total
    if (!current || load !== 'ready' || !Number.isInteger(total) || Math.abs(total) > 12 || preview !== 'idle' || guideLoading) return false
    if (total === playKeyRef.current) { keyRequest.current?.abort(); keyRequest.current = null; setKeyLoading(null); return true }
    keyRequest.current?.abort()
    const abort = new AbortController(); keyRequest.current = abort
    setKeyLoading(total); setError('key', null)
    // 가이드가 켜져 있으면 가이드도 같은 키로 함께 바꾼다. 꺼져 있으면 켤 때 그 키로 받는다.
    const withGuide = controlsRef.current.guide.enabled && current.hasTrack('guide') && readyGuideRevision !== null
    try {
      const names: TrackName[] = withGuide ? ['mr', 'vocals', 'guide'] : ['mr', 'vocals']
      if (!await current.replaceTracks(api, song.id, names, method, total, abort.signal) || engine.current !== current) return true
      if (!withGuide) current.removeTrack('guide')
      loadedGuideRevision.current = withGuide ? `${readyGuideRevision}@${total}` : null
      playKeyRef.current = total; setPlayKey(total)
      setReadyKeys((old) => old.includes(total) ? old : [...old, total].sort((a, b) => a - b))
      setKeysAttempt((value) => value + 1)
    } catch (reason) {
      if (!abort.signal.aborted) setError('key', errorMessage(reason, '이 키로 곡 전체를 만들지 못했습니다.'))
    } finally {
      if (keyRequest.current === abort) { keyRequest.current = null; setKeyLoading(null) }
    }
    return true
  }
  function cancelKey(): void { keyRequest.current?.abort(); keyRequest.current = null; setKeyLoading(null) }
  /** 만들어 둔 키를 고르면 고른 키(내보내기 첫 키)도 그 최종 키로 맞추고 바로 바꿔 듣는다. */
  function chooseReadyKey(total: number): void {
    if (Math.abs(total) > 12) return
    const shift = gender === 'm2f' ? 5 : gender === 'f2m' ? -5 : 0
    const nextGender = Math.abs(total - shift) <= 12 ? gender : null
    const nextKey = total - (nextGender === null ? 0 : shift)
    if (nextKey !== key || nextGender !== gender) { setKeyState(nextKey); setGenderState(nextGender); saveKey({ key: nextKey, gender: nextGender }) }
    void applyKey(total)
  }
  function stopPreview(): void { const at = pause(); engine.current?.seek(at); setPreview('idle'); setRepeating(false) }
  function audioPlay(): void { if (modeRef.current === 'original') { playingRef.current = true; setPlaying(true) } }
  function audioPause(): void { if (modeRef.current === 'original') { playingRef.current = false; setPlaying(false) } }
  function audioEnd(): void {
    // 끄는 동안 곡 끝으로 옮겨 생긴 종료는 반복 재시작으로 처리하지 않는다.
    if (modeRef.current !== 'original' || scrubbing.current) return
    if (repeating && block && loopEnd !== undefined && loopEnd > block.show && audio.current) {
      audio.current.currentTime = block.show
      setPosition(block.show)
      void audio.current.play().catch((reason: unknown) => { playingRef.current = false; setPlaying(false); setRepeating(false); setError('playback', errorMessage(reason, '오디오를 재생하지 못했습니다.')) })
      return
    }
    playingRef.current = false; setPlaying(false); setRepeating(false)
  }
  function audioTime(time: number): void {
    // 끄는 동안은 탐색 바가 위치를 정한다(반복 구간 밖으로 끌어도 되돌리지 않는다).
    if (modeRef.current !== 'original' || scrubbing.current) return
    if (repeating && block && loopEnd !== undefined && time >= loopEnd && audio.current) { audio.current.currentTime = block.show; time = block.show }
    setPosition(time)
  }
  applyKeyRef.current = applyKey
  function retry(kind: MixerErrorKind): void {
    if (kind === 'load') setLoadAttempt((value) => value + 1)
    else if (kind === 'key') void applyKey(lastKeyRequest.current)
    else if (kind === 'peak') setPeakAttempt((value) => value + 1)
    else if (kind === 'guide') { if (controls.guide.enabled) setGuideAttempt((value) => value + 1); else void toggleGuide() }
    else if (kind === 'save') commitGuide(controls.guide.db)
    else if (kind === 'mixerSave') { if (failedMixer.current) saveMixer(failedMixer.current) }
    else setError(kind, null)
  }
  return { audio, clock, mixer: { mode, controls, load, guideLoading, guideSaving, reduction, errors, key, gender, preview, method, playKey, keyLoading, readyKeys,
    setTrack, commitGuide, toggleGuide, playAll, repeat, seek, beginScrub, scrubTo, endScrub, selectMode, hearKey, stopPreview, setKey, setGender, applyKey, cancelKey, chooseReadyKey,
    retry, pause, audioPlay, audioPause, audioEnd, audioTime } }
}
