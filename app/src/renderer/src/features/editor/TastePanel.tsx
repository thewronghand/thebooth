import { Button, Radio, Tooltip } from '@thewrong/ui'
import { Pause, Play } from 'lucide-react'
import { useCallback, useId, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useJob } from '@/hooks/useJob'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Api, type Model, type Song, type TasteResult } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { interval } from '@/lib/scheduler'
import { SeekBar } from './SeekBar'
import { formatTime } from './timeFormat'
import { TasteEngine } from './tasteEngine'
import { initialPlayer, pending, reduce, visible, type PlayerEffect, type PlayerEvent, type PlayerState, type TasteListen, type ValidResult } from './tastePlayer'

export const TASTE_SECONDS = 20
type RowStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'
export interface TasteRow { status: RowStatus; start: number; progress: number | null; error: string | null }
type QueueItem = { modelId: string; start: number }

export function initialTasteStart(position: number, duration: number): number {
  const value = position > 0 ? position : duration > 0 ? duration / 3 : 0
  const floored = Math.floor(value)
  return duration > 0 ? Math.max(0, Math.min(floored, Math.floor(duration - TASTE_SECONDS))) : floored
}

export function tasteWindow(start: number, duration: number): { left: number; width: number } | null {
  if (!(duration > 0)) return null
  const at = Math.max(0, Math.min(start, duration))
  return { left: (at / duration) * 100, width: (Math.min(TASTE_SECONDS, duration - at) / duration) * 100 }
}

const centis = (seconds: number) => Math.round(seconds * 100)
const rowKey = (modelId: string, start: number) => `${modelId}@${centis(start)}`
const listenLabel: Record<TasteListen, string> = { mr: 'MR', vocals: '보컬', source: '원곡' }
function validFor(items: TasteResult[], segment: number | null, model: string): ValidResult[] {
  if (segment === null) return []
  return items.filter((item) => item.valid && item.model_id === model && centis(item.start) === centis(segment)).map((item) => ({ id: item.taste_id, model: item.model_id, gains: [item.gains.mr, item.gains.vocals, item.gains.mix] }))
}
function segmentOf(start: number, songDuration: number): number | null {
  return songDuration > 0 && start > songDuration - 5 ? null : start
}

interface Props {
  api: Api
  song: Song
  models: Model[] | null
  selectedModel: string
  position: number
  duration: number
  onBeforePlay: () => void
  ref?: Ref<TasteCommands>
}

export interface TasteCommands {
  selectModel: (model: string) => void
  stop: () => void
}

export function TastePanel({ api, song, models, selectedModel, position, duration, onBeforePlay, ref }: Props) {
  const [metaDuration, setMetaDuration] = useState(0)
  const songDuration = duration > 0 ? duration : metaDuration
  const [sourcePosition, setSourcePosition] = useState(() => initialTasteStart(position, duration))
  const [sourcePlaying, setSourcePlaying] = useState(false)
  const [sourceError, setSourceError] = useState<string | null>(null)
  const [sourceFailed, setSourceFailed] = useState(false)
  const sourceRequested = useRef(false)
  const sourceNoteId = useId()
  const sourceAudio = useRef<HTMLAudioElement | null>(null)
  const sourceScrub = useRef<{ resume: boolean } | null>(null)
  const touched = useRef(false)
  const initialPosition = useRef(position)
  const [resultStart, setResultStart] = useState<number | null>(null)
  const [resultDrag, setResultDrag] = useState<number | null>(null)
  const resultScrub = useRef<{ resume: boolean } | null>(null)
  const [rows, setRows] = useState<Record<string, TasteRow>>({})
  const queue = useRef<QueueItem[]>([])
  const [current, setCurrent] = useState<{ modelId: string; start: number; jobId: string; tasteId: string } | null>(null)
  const cancelAsked = useRef(false)
  const draining = useRef(false)
  const [requesting, setRequesting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [results, setResults] = useState<TasteResult[]>([])
  const [listError, setListError] = useState<string | null>(null)
  const [player, setPlayer] = useState<PlayerState>(() => initialPlayer(null, selectedModel))
  const playerRef = useRef(player)
  const segmentRef = useRef<number | null>(player.segment)
  const modelRef = useRef(selectedModel)
  const [playhead, setPlayhead] = useState(0)
  const engine = useRef<TasteEngine | null>(null)
  const latestRef = useLatestRef({ current, results, run, runNext, refresh })
  const dispatch = useCallback((event: PlayerEvent) => {
    const { state, effects } = reduce(playerRef.current, event)
    playerRef.current = state
    setPlayer(state)
    latestRef.current.run(effects)
  }, [latestRef])
  const handled = useRef(new Set<string>())
  const preferResult = useCallback((tasteId: string) => dispatch({ type: 'prefer', tasteId }), [dispatch])
  const setRow = useCallback((modelId: string, at: number, row: Partial<TasteRow>) => setRows((old) => { const key = rowKey(modelId, at); return { ...old, [key]: { ...(old[key] ?? { status: 'waiting', start: at, progress: null, error: null }), ...row } } }), [])
  const onJob = useCallback((state: JobEventsState) => {
    const running = latestRef.current.current
    if (!running) return
    const snapshot = state.snapshot
    if (state.error) {
      if (handled.current.has(running.jobId)) return
      handled.current.add(running.jobId)
      setRow(running.modelId, running.start, { status: 'failed', error: state.error })
      void latestRef.current.runNext()
      return
    }
    if (!snapshot || snapshot.id !== running.jobId) return
    if (!isTerminal(snapshot.status)) {
      setRow(running.modelId, running.start, { status: 'running', progress: snapshot.stage === 'separate' ? snapshot.progress : null })
      return
    }
    if (handled.current.has(running.jobId)) return
    handled.current.add(running.jobId)
    if (snapshot.status === 'done') {
      setRow(running.modelId, running.start, { status: 'done', progress: 1 })
      preferResult(running.tasteId)
      void latestRef.current.refresh().then(() => latestRef.current.runNext())
    } else if (snapshot.status === 'cancelled') {
      void latestRef.current.refresh().then((items) => {
        const saved = items?.some((item) => item.taste_id === running.tasteId && item.valid)
        setRow(running.modelId, running.start, saved ? { status: 'done', progress: 1 } : { status: 'cancelled' })
        if (saved) preferResult(running.tasteId)
        return latestRef.current.runNext()
      })
    } else {
      setRow(running.modelId, running.start, { status: 'failed', error: snapshot.error ?? '맛보기에 실패했습니다.' })
      void latestRef.current.runNext()
    }
  }, [setRow, preferResult, latestRef])
  useJob(current?.jobId ?? null, onJob)

  const start = Math.floor(sourcePosition)
  const tooLate = songDuration > 0 && start > songDuration - 5
  const noStart = sourceFailed && songDuration <= 0
  const generateAt = noStart ? null : segmentOf(start, songDuration)
  const bar = tasteWindow(start, songDuration)
  const segment = resultStart
  const shown = visible(player)
  const playing = player.phase.kind === 'playing'
  const waiting = pending(player)
  const ready = player.valid.length > 0
  const usable = models?.some((model) => model.id === selectedModel && model.purpose === 'vocal-separation' && model.installed && model.supported) ?? false
  const working = current !== null || requesting
  const segmentEnd = segment === null ? 0 : songDuration > 0 ? Math.min(TASTE_SECONDS, songDuration - segment) : TASTE_SECONDS
  const row = segment === null ? undefined : rows[rowKey(selectedModel, segment)]

  function refresh(signal?: AbortSignal): Promise<TasteResult[] | null> {
    return api.listTastes(song.id).then((value) => {
      if (signal?.aborted) return null
      setResults(value.items); setListError(null)
      dispatch({ type: 'resultsChanged', valid: validFor(value.items, segmentRef.current, modelRef.current), position: engine.current?.position ?? 0 })
      return value.items
    }).catch((reason: unknown) => { if (!signal?.aborted) setListError(errorMessage(reason, '맛보기 결과를 불러오지 못했습니다.')); return null })
  }

  useAbortableEffect((signal) => { void latestRef.current.refresh(signal) }, [api, song.id, latestRef])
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
    sourceAudio.current = element
    signal.addEventListener('abort', () => {
      element.onloadedmetadata = null; element.ontimeupdate = null; element.onplay = null; element.onplaying = null; element.onpause = null; element.onended = null; element.onerror = null
      element.pause(); element.removeAttribute('src'); element.load()
      sourceAudio.current = null
    })
  }, [api, song.id])
  function run(effects: PlayerEffect[]): void {
    const getEngine = () => {
      if (!engine.current) {
        engine.current = new TasteEngine()
        engine.current.onEnd = () => dispatch({ type: 'ended' })
      }
      return engine.current
    }
    const fetcher = (key: string) => {
      const [kind, id, listen] = key.split(':')
      return () => kind === 'source' ? api.tasteSource(song.id, Number(id) / 100) : api.tasteTrack(song.id, id, listen === 'vocals' ? 'vocals' : 'mr')
    }
    for (const effect of effects) {
      if (effect.type === 'beforePlay') { sourceAudio.current?.pause(); onBeforePlay() }
      else if (effect.type === 'load') {
        const value = getEngine()
        void value.load(effect.key, fetcher(effect.key)).then(
          (gain) => dispatch({ type: 'loaded', key: effect.key, gain, position: value.position }),
          (reason: unknown) => dispatch({ type: 'loadFailed', key: effect.key, message: errorMessage(reason, reason instanceof Error ? reason.message : '맛보기를 재생하지 못했습니다.') }))
      } else if (effect.type === 'start') {
        const value = getEngine()
        void value.start(effect.key, effect.position, effect.loop, effect.attenuation).catch((reason: unknown) => dispatch({ type: 'startFailed', key: effect.key, message: errorMessage(reason, '맛보기를 재생하지 못했습니다.'), position: effect.position }))
      }
      else if (effect.type === 'stop') engine.current?.stop()
      else if (effect.type === 'setLoop') engine.current?.setLoop(effect.loop)
      else if (effect.type === 'release') engine.current?.release(effect.keep)
      else { void engine.current?.close(); engine.current = null }
    }
  }
  const enginePosition = () => engine.current?.position ?? 0
  useImperativeHandle(ref, () => ({
    selectModel: (model) => {
      modelRef.current = model
      dispatch({ type: 'preferredModel', model })
      dispatch({ type: 'resultsChanged', valid: validFor(latestRef.current.results, segmentRef.current, model), position: engine.current?.position ?? 0 })
    },
    stop: () => {
      sourceAudio.current?.pause()
      dispatch({ type: 'stop', position: engine.current?.position ?? 0 })
    }
  }), [dispatch, latestRef])
  useAbortableEffect((signal) => { signal.addEventListener('abort', () => dispatch({ type: 'close' })) }, [dispatch])
  useAbortableEffect((signal) => {
    if (!playing) return
    interval(() => { if (engine.current) setPlayhead(engine.current.position) }, 100, signal)
  }, [playing])

  async function runNext(): Promise<void> {
    const item = queue.current.shift()
    if (!item) { draining.current = false; setCurrent(null); setCancelling(false); cancelAsked.current = false; return }
    draining.current = true
    setRow(item.modelId, item.start, { status: 'running', progress: null, error: null })
    setRequesting(true)
    try {
      const response = await api.startTaste(song.id, item.modelId, item.start)
      if (response.job_id === null) {
        setRow(item.modelId, item.start, { status: 'done', progress: 1 })
        await refresh()
        preferResult(response.taste_id)
        setRequesting(false)
        await latestRef.current.runNext()
        return
      }
      setCurrent({ modelId: item.modelId, start: item.start, jobId: response.job_id, tasteId: response.taste_id })
      setRequesting(false)
      if (cancelAsked.current) { cancelAsked.current = false; void api.cancelJob(response.job_id).catch(() => {}) }
    } catch (reason) {
      setRow(item.modelId, item.start, { status: 'failed', error: errorMessage(reason, '맛보기를 시작하지 못했습니다.') })
      setRequesting(false)
      await latestRef.current.runNext()
    }
  }

  function playSource(): void {
    const element = sourceAudio.current
    if (!element) return
    touched.current = true
    setSourceError(null)
    onBeforePlay()
    dispatch({ type: 'stop', position: enginePosition() })
    sourceRequested.current = true
    // 외부 제약: 오류로 멈춘 미디어 요소는 load()로 다시 읽어야 재생된다.
    if (element.error) element.load()
    if (Math.abs(element.currentTime - sourcePosition) > 0.25) element.currentTime = sourcePosition
    void Promise.resolve(element.play()).catch(() => setSourceError('원곡을 재생하지 못했습니다.'))
  }
  function beginSourceSeek(): void {
    touched.current = true
    const element = sourceAudio.current
    sourceScrub.current = { resume: Boolean(element && !element.paused) }
    element?.pause()
  }
  function endSourceSeek(time: number): void {
    const resume = sourceScrub.current?.resume ?? false
    sourceScrub.current = null
    setSourcePosition(time)
    if (sourceAudio.current) sourceAudio.current.currentTime = time
    if (resume) playSource()
  }
  function beginResultSeek(): void {
    const resume = player.phase.kind !== 'idle'
    resultScrub.current = { resume }
    if (resume) dispatch({ type: 'pause', position: enginePosition() })
  }
  function endResultSeek(time: number): void {
    const resume = resultScrub.current?.resume ?? false
    resultScrub.current = null
    setResultDrag(null)
    dispatch({ type: 'seek', position: time })
    if (resume) dispatch({ type: 'play' })
  }
  function enqueue(items: QueueItem[]): void {
    for (const item of items) setRow(item.modelId, item.start, { status: 'waiting', start: item.start, progress: null, error: null })
    queue.current.push(...items)
    if (!draining.current) void runNext()
  }
  function generate(): void {
    if (generateAt === null || !usable) return
    onBeforePlay()
    const at = generateAt
    setResultStart(at)
    if (segment === null || centis(segment) !== centis(at)) {
      const changed = centis(at) / 100
      segmentRef.current = changed
      dispatch({ type: 'changeStart', segment: changed })
      dispatch({ type: 'resultsChanged', valid: validFor(results, changed, modelRef.current), position: engine.current?.position ?? 0 })
    }
    const same = (item: QueueItem | null) => item !== null && item.modelId === selectedModel && centis(item.start) === centis(at)
    if (!same(current) && !queue.current.some(same)) enqueue([{ modelId: selectedModel, start: at }])
  }
  async function cancel(): Promise<void> {
    for (const item of queue.current.splice(0)) setRow(item.modelId, item.start, { status: 'cancelled' })
    if (!current) {
      if (requesting) { cancelAsked.current = true; setCancelling(true) }
      return
    }
    setCancelling(true)
    await api.cancelJob(current.jobId).catch(() => undefined)
  }
  function chooseListen(listen: TasteListen): void { dispatch({ type: 'choose', listen, position: enginePosition() }) }
  const pendingLabel = waiting && `${listenLabel[waiting.listen]} 불러오는 중…`
  const resultPosition = resultDrag ?? (playing ? playhead : player.position)
  const rowLabel = row && (row.status === 'waiting' ? '대기' : row.status === 'running' ? '진행 중' : row.status === 'done' ? '완료' : row.status === 'cancelled' ? '취소됨' : '실패')
  const progressLabel = row?.status === 'running' && row.progress !== null ? `${Math.round(row.progress * 100)}%` : null
  const statusEmpty = !rowLabel && !pendingLabel && !progressLabel
  const resultHint = ready ? null : resultStart === null ? '[생성]을 누르면 만든 결과를 여기서 들을 수 있어요.' : working ? '맛보기를 만드는 중이에요.' : '이 구간을 지금 고른 모델로 만든 결과가 없어요.'

  return <section aria-labelledby="make-taste" className="space-y-3 text-sm">
    <h3 id="make-taste" className="font-semibold">맛보기</h3>
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        {sourcePlaying
          ? <Tooltip content="원곡 일시정지"><Button size="small" variant="secondary" appearance="outlined" aria-label="원곡 일시정지" onClick={() => sourceAudio.current?.pause()}><Pause size={16} aria-hidden="true" /></Button></Tooltip>
          : <Tooltip content="원곡 재생"><Button size="small" variant="secondary" appearance="outlined" aria-label="원곡 재생" disabled={sourceFailed} aria-describedby={sourceFailed ? sourceNoteId : undefined} onClick={playSource}><Play size={16} aria-hidden="true" /></Button></Tooltip>}
        <div className="min-w-32 flex-1">
          <div className="relative mx-2 h-1.5" aria-hidden="true">
            {bar && <div data-taste-window className="absolute inset-y-0 rounded-full bg-amber-400" style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />}
          </div>
          <SeekBar label="원곡 재생 위치" position={sourcePosition} duration={songDuration} onBegin={beginSourceSeek} onMove={(time) => { touched.current = true; setSourcePosition(time) }} onEnd={endSourceSeek} />
        </div>
        <span className="shrink-0 tabular-nums text-slate-600">{formatTime(sourcePosition)} / {formatTime(songDuration)}</span>
        {working
          ? <Button size="small" variant="danger" appearance="outlined" disabled={cancelling} onClick={() => void cancel()}>{cancelling ? '취소하는 중…' : '맛보기 취소'}</Button>
          : <Button size="small" aria-label={`여기서부터 ${TASTE_SECONDS}초 맛보기 생성`} disabled={generateAt === null || !usable} onClick={generate}>생성</Button>}
      </div>
      <p id={noStart ? sourceNoteId : undefined} className="text-xs text-slate-500">{noStart ? '원곡을 읽지 못해 맛보기 시작 위치를 정할 수 없어요.' : tooLate ? '곡 끝에서 5초 이상 앞에서 시작해 주세요.' : `여기서부터 ${TASTE_SECONDS}초: ${formatTime(start)} ~ ${formatTime(songDuration > 0 ? Math.min(songDuration, start + TASTE_SECONDS) : start + TASTE_SECONDS)}`}</p>
      {sourceFailed && !noStart && <p id={sourceNoteId} className="text-xs text-rose-700">원곡을 읽지 못해 위 원곡 플레이어로는 들을 수 없어요. 맛보기 생성은 할 수 있어요.</p>}
      {sourceError && <p className="text-xs text-rose-700" role="alert">{sourceError}</p>}
    </div>
    <section aria-label="맛보기 결과" className="space-y-2 rounded-lg bg-slate-50 p-3">
      {segment !== null && <p data-taste-range className="text-xs font-semibold text-slate-600">{`${formatTime(segment)}부터 ${Number(segmentEnd.toFixed(1))}초`}</p>}
      <div className="flex items-center gap-2">
        {player.phase.kind !== 'idle'
          ? <Tooltip content="맛보기 결과 일시정지"><Button size="small" variant="secondary" appearance="outlined" aria-label="맛보기 결과 일시정지" onClick={() => dispatch({ type: 'pause', position: enginePosition() })}><Pause size={16} aria-hidden="true" /></Button></Tooltip>
          : <Tooltip content="맛보기 결과 재생"><Button size="small" variant="secondary" appearance="outlined" aria-label="맛보기 결과 재생" disabled={!ready} onClick={() => dispatch({ type: 'play' })}><Play size={16} aria-hidden="true" /></Button></Tooltip>}
        <div className="min-w-32 flex-1"><SeekBar label="맛보기 결과 재생 위치" position={resultPosition} duration={segmentEnd} disabled={!ready} onBegin={beginResultSeek} onMove={setResultDrag} onEnd={endResultSeek} /></div>
        <span className="shrink-0 tabular-nums text-slate-600" aria-label="맛보기 결과 재생 시간">{formatTime(resultPosition)} / {formatTime(segmentEnd)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <fieldset><legend className="sr-only">들을 소리</legend><Radio.Group className="flex flex-wrap gap-3">
          <Radio.Item name="taste-listen" value="mr" checked={ready && shown.listen === 'mr'} disabled={!ready} onChange={() => chooseListen('mr')}>MR</Radio.Item>
          <Radio.Item name="taste-listen" value="vocals" checked={ready && shown.listen === 'vocals'} disabled={!ready} onChange={() => chooseListen('vocals')}>보컬</Radio.Item>
          <Radio.Item name="taste-listen" value="source" checked={ready && shown.listen === 'source'} disabled={!ready} onChange={() => chooseListen('source')}>원곡</Radio.Item>
        </Radio.Group></fieldset>
        <Button size="small" variant="secondary" appearance={player.loop ? 'filled' : 'outlined'} aria-label="맛보기 반복" aria-pressed={player.loop} disabled={!ready} onClick={() => dispatch({ type: 'toggleLoop' })}>반복 {player.loop ? '켬' : '끔'}</Button>
      </div>
      {/* 외부 제약: 스크린 리더는 새로 생긴 live region을 읽지 않을 수 있다. */}
      <div data-taste-status-row className={`flex flex-wrap gap-2 text-xs text-slate-600${statusEmpty ? ' m-0' : ''}`}>
        <p role="status" className="flex flex-wrap gap-2">{rowLabel && <span data-taste-status>{rowLabel}</span>}{pendingLabel && <span>{pendingLabel}</span>}</p>
        {progressLabel && <span data-taste-progress className="tabular-nums">{progressLabel}</span>}
      </div>
      {row?.status === 'failed' && row.error && <p className="text-xs text-rose-700" role="alert">{row.error}</p>}
      {resultHint && <p className="text-xs text-slate-500">{resultHint}</p>}
      {player.error && <p className="text-xs text-rose-700" role="alert">{player.error}</p>}
    </section>
    {listError && <p className="text-xs text-rose-700" role="alert">{listError}</p>}
  </section>
}
