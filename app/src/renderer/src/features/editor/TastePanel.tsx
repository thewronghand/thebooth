import { Button, Radio } from '@thewrong/ui'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useJob } from '@/hooks/useJob'
import { errorMessage, type Api, type Model, type Song, type TasteResult } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { SeekBar } from './SeekBar'
import { formatTime } from './timeFormat'
import { TasteEngine } from './tasteEngine'
import { initialPlayer, pending, reduce, visible, type PlayerEffect, type PlayerEvent, type PlayerState, type TasteListen, type ValidResult } from './tastePlayer'

export const TASTE_SECONDS = 20
type RowStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'
export interface TasteRow { status: RowStatus; start: number; progress: number | null; error: string | null }
type QueueItem = { modelId: string; start: number }

/**
 * 시작 위치 기본값: 편집기 재생 위치가 0보다 크면 그 위치, 아니면 곡 길이의 1/3, 모르면 0.
 * 곡 길이를 알면 20초가 곡 안에 들어가도록 `내림(길이 − 20)`을 넘지 않게 한다(0 미만이면 0).
 */
export function initialTasteStart(position: number, duration: number): number {
  const value = position > 0 ? position : duration > 0 ? duration / 3 : 0
  // 초 단위로 내림 — 재생 위치가 조금씩 달라도 같은 구간 결과를 다시 쓰게 한다.
  const floored = Math.floor(value)
  return duration > 0 ? Math.max(0, Math.min(floored, Math.floor(duration - TASTE_SECONDS))) : floored
}

/**
 * 원곡 진행 바 위 "여기서부터 20초" 바의 위치·폭(진행 바 대비 %). 곡 끝을 넘지 않게 폭을 줄인다.
 * 곡 길이를 모르면 null(바를 그리지 않는다).
 */
export function tasteWindow(start: number, duration: number): { left: number; width: number } | null {
  if (!(duration > 0)) return null
  const at = Math.max(0, Math.min(start, duration))
  return { left: (at / duration) * 100, width: (Math.min(TASTE_SECONDS, duration - at) / duration) * 100 }
}

const centis = (seconds: number) => Math.round(seconds * 100)
const rowKey = (modelId: string, start: number) => `${modelId}@${centis(start)}`
const listenLabel: Record<TasteListen, string> = { mr: 'MR', vocals: '보컬', source: '원곡' }
/** 결과 플레이어가 들려줄 결과: 지금 구간 + 위에서 고른 모델의 유효 결과만. */
function validFor(items: TasteResult[], segment: number | null, model: string): ValidResult[] {
  if (segment === null) return []
  return items.filter((item) => item.valid && item.model_id === model && centis(item.start) === centis(segment)).map((item) => ({ id: item.taste_id, model: item.model_id, gains: [item.gains.mr, item.gains.vocals, item.gains.mix] }))
}
/** 맛볼 수 있는 구간 시작(초). 곡 끝에서 5초 안쪽이면 null. */
function segmentOf(start: number, songDuration: number): number | null {
  return songDuration > 0 && start > songDuration - 5 ? null : start
}

interface Props {
  api: Api
  song: Song
  models: Model[] | null
  /** 만들기 모달에서 고른 분리 모델. 맛보기는 이 모델로 만든다. */
  selectedModel: string
  position: number
  duration: number
  active: boolean
  stopToken: number
  onBeforePlay: () => void
}

/**
 * 맛보기: 원곡 플레이어로 시작 위치를 고르고(재생 위치에서 20초), [생성]으로 고른 모델의 결과를 만들어
 * 결과 플레이어로 듣는다. 결과 플레이어는 결과가 생기기 전까지 꺼져 있다.
 */
export function TastePanel({ api, song, models, selectedModel, position, duration, active, stopToken, onBeforePlay }: Props) {
  const [metaDuration, setMetaDuration] = useState(0)
  const songDuration = duration > 0 ? duration : metaDuration
  // 원곡 플레이어(전체 곡). 재생 위치가 곧 맛보기 시작 위치다.
  const [sourcePosition, setSourcePosition] = useState(() => initialTasteStart(position, duration))
  const [sourcePlaying, setSourcePlaying] = useState(false)
  const [sourceError, setSourceError] = useState<string | null>(null)
  // 원곡을 읽지 못함(메타데이터를 읽기 전 실패). 곡 길이도 모르면 시작 위치를 정할 수 없어 [생성]을 끈다.
  // 메타데이터를 읽은 뒤의 오류는 일시적일 수 있어 ▶를 끄지 않고 다시 누르면 새로 읽는다. 메타데이터·재생이 되면 해제한다.
  const [sourceFailed, setSourceFailed] = useState(false)
  // 원곡 ▶를 눌러 재생을 요청했고 아직 멈추지 않았다. 메타데이터 뒤 오류를 알릴지 정한다.
  const sourceRequested = useRef(false)
  const sourceNoteId = useId()
  const sourceAudio = useRef<HTMLAudioElement | null>(null)
  const sourceScrub = useRef<{ resume: boolean } | null>(null)
  // 사용자가 원곡 위치를 건드리기 전까지는 메타데이터로 곡 길이를 알게 될 때 기본 위치를 다시 잡는다.
  const touched = useRef(false)
  const initialPosition = useRef(position)
  // 결과 플레이어가 가리키는 구간. [생성]을 누르기 전에는 없다.
  const [resultStart, setResultStart] = useState<number | null>(null)
  const [resultDrag, setResultDrag] = useState<number | null>(null)
  const resultScrub = useRef<{ resume: boolean } | null>(null)
  const [rows, setRows] = useState<Record<string, TasteRow>>({})
  const queue = useRef<QueueItem[]>([])
  const [current, setCurrent] = useState<{ modelId: string; start: number; jobId: string; tasteId: string } | null>(null)
  // 응답이 오기 전에 취소를 눌렀으면 응답으로 받은 작업을 바로 취소한다.
  const cancelAsked = useRef(false)
  // 대기열을 돌리는 중인지. 렌더 시점 값 대신 ref로 봐야 마지막 작업 직후 누른 요청도 바로 시작된다.
  const draining = useRef(false)
  const [requesting, setRequesting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [results, setResults] = useState<TasteResult[]>([])
  const [listError, setListError] = useState<string | null>(null)
  // 재생기 상태는 상태 기계(tastePlayer) 하나에만 있다. 엔진 호출·받기는 그 effects로만 한다.
  const [player, setPlayer] = useState<PlayerState>(() => initialPlayer(null, selectedModel))
  const playerRef = useRef(player)
  const segmentRef = useRef<number | null>(player.segment)
  const modelRef = useRef(selectedModel)
  const resultsRef = useRef<TasteResult[]>([])
  const [playhead, setPlayhead] = useState(0)
  const engine = useRef<TasteEngine | null>(null)
  const runRef = useRef<(effects: PlayerEffect[]) => void>(() => {})
  const dispatch = useCallback((event: PlayerEvent) => {
    const { state, effects } = reduce(playerRef.current, event)
    playerRef.current = state
    setPlayer(state)
    runRef.current(effects)
  }, [])
  const handled = useRef(new Set<string>())
  const next = useRef<() => Promise<void>>(async () => {})
  const refreshRef = useRef<() => Promise<TasteResult[] | null>>(async () => null)
  const currentRef = useRef(current)
  useEffect(() => { currentRef.current = current })
  // 새 결과는 상태 기계가 멈춘 상태에서만 고른다(재생·받는 중에는 버림).
  const preferResult = useCallback((tasteId: string) => dispatch({ type: 'prefer', tasteId }), [dispatch])
  // 상태 줄은 (모델, 구간)마다 따로 둔다.
  const setRow = useCallback((modelId: string, at: number, row: Partial<TasteRow>) => setRows((old) => { const key = rowKey(modelId, at); return { ...old, [key]: { ...(old[key] ?? { status: 'waiting', start: at, progress: null, error: null }), ...row } } }), [])
  // 작업 스트림의 상태를 모델별 줄에 반영한다(콜백은 useJob의 구독 쪽에서 불린다).
  const onJob = useCallback((state: JobEventsState) => {
    const running = currentRef.current
    if (!running) return
    const snapshot = state.snapshot
    if (state.error) {
      if (handled.current.has(running.jobId)) return
      handled.current.add(running.jobId)
      setRow(running.modelId, running.start, { status: 'failed', error: state.error })
      void next.current()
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
      void refreshRef.current().then(() => next.current())
    } else if (snapshot.status === 'cancelled') {
      // 게시 직후에 취소가 오면 결과는 저장돼 있을 수 있다 — 목록을 다시 받아 확인한다.
      void refreshRef.current().then((items) => {
        const saved = items?.some((item) => item.taste_id === running.tasteId && item.valid)
        setRow(running.modelId, running.start, saved ? { status: 'done', progress: 1 } : { status: 'cancelled' })
        if (saved) preferResult(running.tasteId)
        return next.current()
      })
    } else {
      setRow(running.modelId, running.start, { status: 'failed', error: snapshot.error ?? '맛보기에 실패했습니다.' })
      void next.current()
    }
  }, [setRow, preferResult])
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

  const refresh = useCallback(async () => {
    try {
      const value = await api.listTastes(song.id)
      // 목록과 재생기의 유효 결과를 같은 곳에서 함께 바꿔 한 렌더에 맞춘다.
      setResults(value.items); setListError(null)
      dispatch({ type: 'resultsChanged', valid: validFor(value.items, segmentRef.current, modelRef.current), position: engine.current?.position ?? 0 })
      return value.items
    }
    catch (reason) { setListError(errorMessage(reason, '맛보기 결과를 불러오지 못했습니다.')); return null }
  }, [api, song.id, dispatch])

  // 저장된 맛보기 결과 목록을 사이드카에서 받아 온다(같은 구간·모델이면 [생성]이 바로 다시 쓴다).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { refreshRef.current = refresh }, [refresh])
  // 원곡 플레이어. 곡 길이를 모르면(분리 전) 메타데이터에서 읽어 기본 시작 위치를 1/3로 잡는다.
  useEffect(() => {
    if (typeof Audio === 'undefined') return
    const element = new Audio()
    element.preload = 'metadata'
    let metadataLoaded = false
    element.onloadedmetadata = () => {
      metadataLoaded = true
      setSourceFailed(false)
      if (!Number.isFinite(element.duration) || element.duration <= 0) return
      setMetaDuration(element.duration)
      // 메타데이터가 늦게 오므로 사용자가 건드리지 않았을 때만 기본값을 바꾼다.
      // 재생 위치가 있어도 곡 길이를 알게 되면 20초가 곡 안에 들어가게 상한을 적용한다.
      if (!touched.current) setSourcePosition(initialTasteStart(initialPosition.current, element.duration))
    }
    element.ontimeupdate = () => { if (!sourceScrub.current) setSourcePosition(element.currentTime) }
    element.onplay = () => setSourcePlaying(true)
    element.onplaying = () => setSourceFailed(false)
    element.onpause = () => { sourceRequested.current = false; setSourcePlaying(false) }
    element.onended = () => { sourceRequested.current = false; setSourcePlaying(false) }
    element.onerror = () => {
      // 메타데이터를 읽은 뒤의 오류는 재생 중이거나 재생을 요청한 뒤에만 알린다(가만히 있을 때 난 오류로 경고를 띄우지 않는다).
      // 실측(Electron Chromium, uiRender): 재생 중 연결이 깨지면 pause 없이 paused=false인 채 error만 온다 — pause에서 요청 표시를 풀어도 이 경고를 놓치지 않는다.
      const wanted = sourceRequested.current || !element.paused
      sourceRequested.current = false
      setSourcePlaying(false)
      if (!metadataLoaded) setSourceFailed(true)
      else if (wanted) setSourceError('원곡을 재생하지 못했습니다.')
    }
    element.src = api.audioUrl(song.id, 'mix')
    sourceAudio.current = element
    return () => {
      element.onloadedmetadata = null; element.ontimeupdate = null; element.onplay = null; element.onplaying = null; element.onpause = null; element.onended = null; element.onerror = null
      element.pause(); element.removeAttribute('src'); element.load()
      sourceAudio.current = null
    }
  }, [api, song.id])
  // effects 실행기: 상태 기계가 정한 것만 엔진·사이드카에 한다.
  useEffect(() => {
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
    runRef.current = (effects) => {
      for (const effect of effects) {
        // 결과를 틀면 원곡 플레이어는 멈춘다(두 소리가 겹치지 않게).
        if (effect.type === 'beforePlay') { sourceAudio.current?.pause(); onBeforePlay() }
        else if (effect.type === 'load') {
          const value = getEngine()
          void value.load(effect.key, fetcher(effect.key)).then(
            (gain) => dispatch({ type: 'loaded', key: effect.key, gain, position: value.position }),
            (reason: unknown) => dispatch({ type: 'loadFailed', key: effect.key, message: errorMessage(reason, reason instanceof Error ? reason.message : '맛보기를 재생하지 못했습니다.') }))
        } else if (effect.type === 'start') {
          const value = getEngine()
          // 시작 실패(컨텍스트 resume·오디오 장치)는 상태 기계로 돌려 playing에 머물지 않게 한다.
          void value.start(effect.key, effect.position, effect.loop, effect.attenuation).catch((reason: unknown) => dispatch({ type: 'startFailed', key: effect.key, message: errorMessage(reason, '맛보기를 재생하지 못했습니다.'), position: effect.position }))
        }
        else if (effect.type === 'stop') engine.current?.stop()
        else if (effect.type === 'setLoop') engine.current?.setLoop(effect.loop)
        else if (effect.type === 'release') engine.current?.release(effect.keep)
        else { void engine.current?.close(); engine.current = null }
      }
    }
  })
  const enginePosition = () => engine.current?.position ?? 0
  // 아래 effect들은 외부 변화(구간·결과 목록·Modal 선택·단계)를 상태 기계 이벤트로 넘긴다.
  const segmentKey = segment === null ? null : centis(segment)
  useEffect(() => {
    const at = segmentKey === null ? null : segmentKey / 100
    segmentRef.current = at
    dispatch({ type: 'changeStart', segment: at })
    dispatch({ type: 'resultsChanged', valid: validFor(resultsRef.current, at, modelRef.current), position: engine.current?.position ?? 0 })
  }, [segmentKey, dispatch])
  useEffect(() => { resultsRef.current = results }, [results])
  // 위에서 모델을 바꾸면 결과 플레이어도 그 모델의 결과만 가리킨다(없으면 꺼진다).
  useEffect(() => {
    modelRef.current = selectedModel
    dispatch({ type: 'preferredModel', model: selectedModel })
    dispatch({ type: 'resultsChanged', valid: validFor(resultsRef.current, segmentRef.current, selectedModel), position: engine.current?.position ?? 0 })
  }, [selectedModel, dispatch])
  // 설정 단계를 벗어나거나 숨겨지거나 만들기를 누르면 멈춘다(받는 중인 요청도 버린다).
  useEffect(() => {
    if (active && stopToken === 0) return
    sourceAudio.current?.pause()
    dispatch({ type: 'stop', position: engine.current?.position ?? 0 })
  }, [active, stopToken, dispatch])
  useEffect(() => () => dispatch({ type: 'close' }), [dispatch])
  useEffect(() => {
    if (!playing) return
    const timer = globalThis.setInterval(() => { if (engine.current) setPlayhead(engine.current.position) }, 100)
    return () => globalThis.clearInterval(timer)
  }, [playing])

  const runNext = useCallback(async (): Promise<void> => {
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
        await next.current()
        return
      }
      setCurrent({ modelId: item.modelId, start: item.start, jobId: response.job_id, tasteId: response.taste_id })
      setRequesting(false)
      if (cancelAsked.current) { cancelAsked.current = false; void api.cancelJob(response.job_id).catch(() => {}) }
    } catch (reason) {
      setRow(item.modelId, item.start, { status: 'failed', error: errorMessage(reason, '맛보기를 시작하지 못했습니다.') })
      setRequesting(false)
      await next.current()
    }
  }, [api, song.id, refresh, setRow, preferResult])
  useEffect(() => { next.current = runNext }, [runNext])

  function playSource(): void {
    const element = sourceAudio.current
    if (!element) return
    touched.current = true
    setSourceError(null)
    onBeforePlay()
    dispatch({ type: 'stop', position: enginePosition() })
    sourceRequested.current = true
    // 재생 중 오류로 멈춘 요소는 다시 읽어야 재생할 수 있다.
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
  /** 지금 원곡 재생 위치에서 20초를 위에서 고른 모델로 만든다. 이미 만든 결과면 사이드카가 바로 돌려준다. */
  function generate(): void {
    if (generateAt === null || !usable) return
    onBeforePlay()
    const at = generateAt
    setResultStart(at)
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
    try { await api.cancelJob(current.jobId) } catch { /* 이미 끝난 작업이면 종료 이벤트가 온다 */ }
  }
  function chooseListen(listen: TasteListen): void { dispatch({ type: 'choose', listen, position: enginePosition() }) }
  const pendingLabel = waiting && `${listenLabel[waiting.listen]} 불러오는 중…`
  const resultPosition = resultDrag ?? (playing ? playhead : player.position)
  // 상태(role=status)에는 단계 변화만 둔다. 진행률은 자주 바뀌어 낭독이 잦으므로 status 밖에 둔다(가상 커서로는 읽힌다).
  const rowLabel = row && (row.status === 'waiting' ? '대기' : row.status === 'running' ? '진행 중' : row.status === 'done' ? '완료' : row.status === 'cancelled' ? '취소됨' : '실패')
  const progressLabel = row?.status === 'running' && row.progress !== null ? `${Math.round(row.progress * 100)}%` : null
  const statusEmpty = !rowLabel && !pendingLabel && !progressLabel
  const resultHint = ready ? null : resultStart === null ? '[생성]을 누르면 만든 결과를 여기서 들을 수 있어요.' : working ? '맛보기를 만드는 중이에요.' : '이 구간을 지금 고른 모델로 만든 결과가 없어요.'

  return <section aria-labelledby="make-taste" className="space-y-3 text-sm">
    <h3 id="make-taste" className="font-semibold">맛보기</h3>
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        {sourcePlaying
          ? <Button size="small" variant="secondary" appearance="outlined" aria-label="원곡 일시정지" onClick={() => sourceAudio.current?.pause()}>⏸</Button>
          : <Button size="small" variant="secondary" appearance="outlined" aria-label="원곡 재생" disabled={sourceFailed} aria-describedby={sourceFailed ? sourceNoteId : undefined} onClick={playSource}>▶</Button>}
        <div className="min-w-32 flex-1">
          {/* 재생 위치 점(슬라이더 thumb 16px의 가운데) 위에 "여기서부터 20초" 바 */}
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
          ? <Button size="small" variant="secondary" appearance="outlined" aria-label="맛보기 결과 일시정지" onClick={() => dispatch({ type: 'pause', position: enginePosition() })}>⏸</Button>
          : <Button size="small" variant="secondary" appearance="outlined" aria-label="맛보기 결과 재생" disabled={!ready} onClick={() => dispatch({ type: 'play' })}>▶</Button>}
        <div className="min-w-32 flex-1"><SeekBar label="맛보기 결과 재생 위치" position={resultPosition} duration={segmentEnd} disabled={!ready} onBegin={beginResultSeek} onMove={setResultDrag} onEnd={endResultSeek} /></div>
        <span className="shrink-0 tabular-nums text-slate-600" aria-label="맛보기 결과 재생 시간">{formatTime(resultPosition)} / {formatTime(segmentEnd)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <fieldset><legend className="sr-only">들을 소리</legend><Radio.Group className="flex flex-wrap gap-3">
          <Radio.Item name="taste-listen" value="mr" checked={ready && shown.listen === 'mr'} disabled={!ready} onChange={() => chooseListen('mr')}>MR</Radio.Item>
          <Radio.Item name="taste-listen" value="vocals" checked={ready && shown.listen === 'vocals'} disabled={!ready} onChange={() => chooseListen('vocals')}>보컬</Radio.Item>
          <Radio.Item name="taste-listen" value="source" checked={ready && shown.listen === 'source'} disabled={!ready} onChange={() => chooseListen('source')}>원곡</Radio.Item>
        </Radio.Group></fieldset>
        {/* 반복은 지금 소스의 loop만 바꾼다(다시 시작하지 않음). 원곡도 같은 구간·같은 감쇠로 비교한다 */}
        <Button size="small" variant="secondary" appearance={player.loop ? 'filled' : 'outlined'} aria-label="맛보기 반복" aria-pressed={player.loop} disabled={!ready} onClick={() => dispatch({ type: 'toggleLoop' })}>반복 {player.loop ? '켬' : '끔'}</Button>
      </div>
      {/* 상태 영역은 늘 두고 내용만 바꾼다(새로 생기는 live region은 읽히지 않을 수 있다). 비었을 때는 여백도 없앤다 */}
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
