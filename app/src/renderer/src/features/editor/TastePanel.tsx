import { Button, Checkbox, Radio } from '@thewrong/ui'
import { useCallback, useEffect, useRef, useState } from 'react'
import { CHECKBOX_CLASS_NAME } from '@/components/checkboxStyles'
import { formatSize } from '@/features/prepare/modelDisplay'
import { useJob } from '@/hooks/useJob'
import { errorMessage, type Api, type Model, type Song, type TasteResult } from '@/lib/api'
import { isTerminal, type JobEventsState } from '@/lib/jobEvents'
import { formatTime, parseTime } from './timeFormat'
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

const centis = (seconds: number) => Math.round(seconds * 100)
const rowKey = (modelId: string, start: number) => `${modelId}@${centis(start)}`
const listenLabel: Record<TasteListen, string> = { mr: 'MR', vocals: '보컬', source: '원곡' }
function validFor(items: TasteResult[], segment: number | null): ValidResult[] {
  if (segment === null) return []
  return items.filter((item) => item.valid && centis(item.start) === centis(segment)).map((item) => ({ id: item.taste_id, model: item.model_id, gains: [item.gains.mr, item.gains.vocals, item.gains.mix] }))
}
/** 맛볼 수 있는 구간 시작(초). 입력이 틀렸거나 곡 끝에서 5초 안쪽이면 null. */
function segmentOf(start: number | null, songDuration: number): number | null {
  return start !== null && !(songDuration > 0 && start > songDuration - 5) ? start : null
}

interface Props {
  api: Api
  song: Song
  models: Model[] | null
  selectedModel: string
  position: number
  duration: number
  active: boolean
  stopToken: number
  onBeforePlay: () => void
  onModelsChanged: () => unknown
}

export function TastePanel({ api, song, models, selectedModel, position, duration, active, stopToken, onBeforePlay, onModelsChanged }: Props) {
  // 접혀 있는 동안은 아무것도 요청하지 않는다(설정 단계가 무거워지지 않게).
  const [opened, setOpened] = useState(false)
  const [metaDuration, setMetaDuration] = useState(0)
  const songDuration = duration > 0 ? duration : metaDuration
  const [startText, setStartText] = useState(() => formatTime(initialTasteStart(position, duration)))
  const edited = useRef(false)
  // 사용자가 체크를 손대기 전까지는 Modal에서 지금 고른 모델 하나를 따라간다.
  const [picked, setPicked] = useState<string[] | null>(null)
  const checked = picked ?? [selectedModel]
  const [rows, setRows] = useState<Record<string, TasteRow>>({})
  const queue = useRef<QueueItem[]>([])
  const [current, setCurrent] = useState<{ modelId: string; start: number; jobId: string; tasteId: string } | null>(null)
  // 응답이 오기 전에 취소를 눌렀으면 응답으로 받은 작업을 바로 취소한다.
  const cancelAsked = useRef(false)
  // 대기열을 돌리는 중인지. 렌더 시점 값 대신 ref로 봐야 마지막 작업 직후 누른 요청도 바로 시작된다.
  const draining = useRef(false)
  const [requesting, setRequesting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [pull, setPull] = useState<{ modelId: string; jobId: string } | null>(null)
  const [pullError, setPullError] = useState<string | null>(null)
  const [results, setResults] = useState<TasteResult[]>([])
  const [listError, setListError] = useState<string | null>(null)
  // 재생기 상태는 상태 기계(tastePlayer) 하나에만 있다. 엔진 호출·받기는 그 effects로만 한다.
  const [player, setPlayer] = useState<PlayerState>(() => initialPlayer(segmentOf(parseTime(formatTime(initialTasteStart(position, duration))), duration), selectedModel))
  const playerRef = useRef(player)
  const segmentRef = useRef<number | null>(player.segment)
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
  const modelsChanged = useRef(onModelsChanged)
  const currentRef = useRef(current)
  const pullRef = useRef(pull)
  useEffect(() => { currentRef.current = current; pullRef.current = pull; modelsChanged.current = onModelsChanged })
  // 새 결과는 상태 기계가 멈춘 상태에서만 고른다(재생·받는 중에는 버림).
  const preferResult = useCallback((tasteId: string) => dispatch({ type: 'prefer', tasteId }), [dispatch])
  // 상태 줄은 (모델, 구간)마다 따로 둔다 — 구간을 바꾸면 그 구간의 줄만 보인다.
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
  const onPull = useCallback((state: JobEventsState) => {
    const active = pullRef.current
    const snapshot = state.snapshot
    if (active && state.error && !handled.current.has(active.jobId)) {
      handled.current.add(active.jobId)
      setPullError(state.error); setPull(null)
      return
    }
    if (!active || !snapshot || snapshot.id !== active.jobId || !isTerminal(snapshot.status) || handled.current.has(active.jobId)) return
    handled.current.add(active.jobId)
    if (snapshot.status === 'done') void Promise.resolve(modelsChanged.current()).then(() => setPull(null))
    else { setPullError(snapshot.error ?? '모델을 받지 못했습니다.'); setPull(null) }
  }, [])
  useJob(current?.jobId ?? null, onJob)
  const pullJob = useJob(pull?.jobId ?? null, onPull)

  const start = parseTime(startText)
  const tooLate = start !== null && songDuration > 0 && start > songDuration - 5
  const startError = start === null ? '시작 위치는 m:ss 또는 초로 입력하세요.' : tooLate ? '곡 끝에서 5초 이상 앞에서 시작해 주세요.' : null
  const segment = segmentOf(start, songDuration)
  const shown = visible(player)
  const playing = player.phase.kind === 'playing'
  const waiting = pending(player)
  const others = [...new Map(results.filter((item) => item.valid && (segment === null || centis(item.start) !== centis(segment))).map((item) => [centis(item.start), item.start])).values()]
  const hidden = results.filter((item) => !item.valid).length
  const separators = models?.filter((model) => model.purpose === 'vocal-separation') ?? []
  const working = current !== null || requesting
  const segmentEnd = segment === null ? 0 : songDuration > 0 ? Math.min(TASTE_SECONDS, songDuration - segment) : TASTE_SECONDS

  const refresh = useCallback(async () => {
    try {
      const value = await api.listTastes(song.id)
      // 목록과 재생기의 유효 결과를 같은 곳에서 함께 바꿔 한 렌더에 맞춘다(라디오는 player.valid로 그린다).
      setResults(value.items); setListError(null)
      dispatch({ type: 'resultsChanged', valid: validFor(value.items, segmentRef.current), position: engine.current?.position ?? 0 })
      return value.items
    }
    catch (reason) { setListError(errorMessage(reason, '맛보기 결과를 불러오지 못했습니다.')); return null }
  }, [api, song.id, dispatch])

  // 저장된 맛보기 결과 목록을 사이드카에서 받아 온다.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (opened) void refresh() }, [opened, refresh])
  useEffect(() => { refreshRef.current = refresh }, [refresh])
  // 곡 길이를 모르면(분리 전) 원곡 메타데이터에서 읽어 기본 시작 위치를 1/3로 잡는다.
  useEffect(() => {
    if (!opened || duration > 0 || typeof Audio === 'undefined') return
    const element = new Audio()
    element.preload = 'metadata'
    element.onloadedmetadata = () => {
      if (!Number.isFinite(element.duration) || element.duration <= 0) return
      setMetaDuration(element.duration)
      // 메타데이터가 늦게 오므로 사용자가 고치지 않았을 때만 기본값을 바꾼다.
      // 재생 위치가 있어도 곡 길이를 알게 되면 20초가 곡 안에 들어가게 상한을 적용한다.
      if (!edited.current) setStartText(formatTime(initialTasteStart(position, element.duration)))
    }
    element.src = api.audioUrl(song.id, 'mix')
    return () => { element.onloadedmetadata = null; element.removeAttribute('src'); element.load() }
  }, [opened, api, song.id, duration, position])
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
        if (effect.type === 'beforePlay') onBeforePlay()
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
    dispatch({ type: 'resultsChanged', valid: validFor(resultsRef.current, at), position: engine.current?.position ?? 0 })
  }, [segmentKey, dispatch])
  useEffect(() => { resultsRef.current = results }, [results])
  useEffect(() => { dispatch({ type: 'preferredModel', model: selectedModel }) }, [selectedModel, dispatch])
  // 설정 단계를 벗어나거나 숨겨지거나 만들기를 누르면 멈춘다(받는 중인 요청도 버린다).
  useEffect(() => {
    if (active && stopToken === 0) return
    dispatch({ type: 'stop', position: engine.current?.position ?? 0 })
  }, [active, stopToken, dispatch])
  useEffect(() => () => dispatch({ type: 'close' }), [dispatch])
  useEffect(() => {
    if (!playing) return
    const timer = window.setInterval(() => { if (engine.current) setPlayhead(engine.current.position) }, 100)
    return () => window.clearInterval(timer)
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

  // 구간이 바뀌면 상태 기계가 엔진을 멈추고 처음 위치로 돌린다(위 changeStart effect).
  function changeStart(text: string): void {
    edited.current = true
    setStartText(text)
  }
  function enqueue(items: QueueItem[]): void {
    for (const item of items) setRow(item.modelId, item.start, { status: 'waiting', start: item.start, progress: null, error: null })
    queue.current.push(...items)
    if (!draining.current) void runNext()
  }
  function taste(): void {
    if (segment === null || !checked.length) return
    onBeforePlay()
    const usable = checked.filter((id) => separators.some((model) => model.id === id && model.installed && model.supported))
    const at = segment
    const same = (item: { modelId: string; start: number } | null, id: string) => item !== null && item.modelId === id && centis(item.start) === centis(at)
    enqueue(usable.filter((id) => !queue.current.some((item) => same(item, id)) && !same(current, id)).map((modelId) => ({ modelId, start: at })))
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
  async function download(modelId: string): Promise<void> {
    setPullError(null)
    try { setPull({ modelId, jobId: (await api.pullModel(modelId)).job_id }) }
    catch (reason) { setPullError(errorMessage(reason, '모델을 받을 수 없습니다.')) }
  }
  // 축별로 보낸다: 받는 동안 다른 축을 눌러도 앞서 고른 축이 사라지지 않는다.
  function chooseListen(listen: TasteListen): void { dispatch({ type: 'choose', listen, position: enginePosition() }) }
  function chooseModel(tasteId: string): void { dispatch({ type: 'choose', tasteId, position: enginePosition() }) }
  const pendingLabel = waiting && `${listenLabel[waiting.listen]}${waiting.listen !== 'source' && waiting.tasteId ? ` · ${player.valid.find((item) => item.id === waiting.tasteId)?.model ?? ''}` : ''} 불러오는 중…`

  return <details className="rounded-xl border p-4" onToggle={(event) => { if (event.currentTarget.open) setOpened(true) }}>
    <summary className="cursor-pointer text-sm font-semibold">맛보기 · 구간을 분리해 들어 보기</summary>
    <div className="mt-3 space-y-4 text-sm">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block font-semibold">시작 위치<input aria-label="맛보기 시작 위치" aria-invalid={Boolean(startError)} className="mt-1 block w-28 rounded border border-slate-300 px-2 py-1 font-normal" value={startText} onChange={(event) => changeStart(event.target.value)} /></label>
        <span className="pb-1 text-slate-600">길이 {TASTE_SECONDS}초{segment !== null && songDuration > 0 && segmentEnd < TASTE_SECONDS ? ` (곡 끝까지 ${segmentEnd.toFixed(1)}초)` : ''}</span>
      </div>
      {startError && <p className="text-xs text-rose-700" role="alert">{startError}</p>}
      <fieldset className="space-y-2"><legend className="font-semibold">맛볼 모델</legend>
        {models === null && <p className="text-slate-500">모델 상태를 확인하는 중입니다.</p>}
        {separators.map((model) => {
          const row = segment === null ? undefined : rows[rowKey(model.id, segment)]
          const usable = model.installed && model.supported
          const pulling = pull?.modelId === model.id
          const pullSnapshot = pulling && pullJob.snapshot?.id === pull?.jobId ? pullJob.snapshot : null
          return <div key={model.id} className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2"><Checkbox.Line size={20} className={CHECKBOX_CLASS_NAME} aria-label={`${model.id} 맛보기`} disabled={!usable} checked={usable && checked.includes(model.id)} onChange={(event) => setPicked(event.target.checked ? [...checked.filter((id) => id !== model.id), model.id] : checked.filter((id) => id !== model.id))} />{model.id}</label>
            {!model.supported ? <span className="text-xs text-slate-500">이 컴퓨터에서 지원하지 않아 맛볼 수 없습니다.</span>
              : !model.installed && (pulling
                ? <span className="text-xs text-slate-600" role="status">{pullSnapshot?.status === 'running' ? `받는 중 ${pullSnapshot.progress === null ? '' : `${Math.round(pullSnapshot.progress * 100)}%`}` : '받기 대기 중'}</span>
                : <><span className="text-xs text-slate-500">미설치 · {formatSize(model.size)}</span><Button size="small" appearance="outlined" variant="secondary" aria-label={`${model.id} 받기`} disabled={pull !== null} onClick={() => void download(model.id)}>받기</Button></>)}
            {row && <span className="text-xs" role="status" aria-label={`${model.id} 맛보기 상태`}>{row.status === 'waiting' ? '대기' : row.status === 'running' ? `진행 ${row.progress === null ? '중' : `${Math.round(row.progress * 100)}%`}` : row.status === 'done' ? '완료' : row.status === 'cancelled' ? '취소됨' : '실패'}</span>}
            {row?.status === 'failed' && row.error && <span className="text-xs text-rose-700" role="alert">{row.error}</span>}
            {(row?.status === 'failed' || row?.status === 'cancelled') && usable && <Button size="small" appearance="outlined" variant="secondary" aria-label={`${model.id} 다시 시도`} onClick={() => enqueue([{ modelId: model.id, start: row.start }])}>다시 시도</Button>}
          </div>
        })}
        {pullError && <p className="text-xs text-rose-700" role="alert">{pullError}</p>}
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button size="small" disabled={segment === null || !checked.some((id) => separators.some((model) => model.id === id && model.installed && model.supported))} onClick={taste}>맛보기</Button>
        {working && <Button size="small" variant="danger" appearance="outlined" disabled={cancelling} onClick={() => void cancel()}>{cancelling ? '취소하는 중…' : '맛보기 취소'}</Button>}
      </div>
      <section aria-label="맛보기 재생기" className="space-y-2 rounded-lg bg-slate-50 p-3">
        {player.valid.length > 0 && <fieldset><legend className="text-xs font-semibold">모델</legend><Radio.Group className="flex flex-wrap gap-3">{player.valid.map((item) => <Radio.Item key={item.id} name="taste-model" value={item.id} checked={shown.tasteId === item.id} onChange={() => chooseModel(item.id)}>{item.model}</Radio.Item>)}</Radio.Group></fieldset>}
        <fieldset><legend className="text-xs font-semibold">듣기</legend><Radio.Group className="flex flex-wrap gap-3">
          <Radio.Item name="taste-listen" value="mr" checked={shown.listen === 'mr'} disabled={!shown.tasteId} onChange={() => chooseListen('mr')}>MR</Radio.Item>
          <Radio.Item name="taste-listen" value="vocals" checked={shown.listen === 'vocals'} disabled={!shown.tasteId} onChange={() => chooseListen('vocals')}>보컬</Radio.Item>
          <Radio.Item name="taste-listen" value="source" checked={shown.listen === 'source'} onChange={() => chooseListen('source')}>원곡</Radio.Item>
        </Radio.Group></fieldset>
        <div className="flex flex-wrap items-center gap-2">
          {player.phase.kind !== 'idle' ? <Button size="small" variant="secondary" appearance="outlined" aria-label="맛보기 멈춤" onClick={() => dispatch({ type: 'pause', position: enginePosition() })}>⏸</Button> : <Button size="small" variant="secondary" appearance="outlined" aria-label="맛보기 재생" disabled={segment === null} onClick={() => dispatch({ type: 'play' })}>▶</Button>}
          <Button size="small" variant="secondary" appearance={player.loop ? 'filled' : 'outlined'} aria-label="맛보기 반복" aria-pressed={player.loop} onClick={() => dispatch({ type: 'toggleLoop' })}>반복 {player.loop ? '켬' : '끔'}</Button>
          <span className="tabular-nums text-slate-600" aria-label="맛보기 재생 위치">{formatTime(playing ? playhead : player.position)} / {formatTime(segmentEnd)}</span>
          {pendingLabel && <span className="text-xs text-slate-500" role="status">{pendingLabel}</span>}
        </div>
        {player.valid.length === 0 && <p className="text-xs text-slate-500">맛보기를 실행하기 전에는 이 구간의 원곡만 들을 수 있습니다.</p>}
        {player.error && <p className="text-xs text-rose-700" role="alert">{player.error}</p>}
      </section>
      {others.length > 0 && <div className="space-y-1"><p className="text-xs font-semibold">이전 구간 결과</p><div className="flex flex-wrap gap-2">{others.map((at) => <Button key={centis(at)} size="small" appearance="outlined" variant="secondary" onClick={() => changeStart(formatTime(at))}>{`${formatTime(at)}부터`}</Button>)}</div></div>}
      {hidden > 0 && <p className="text-xs text-slate-500">원곡·모델·MR 방식이 바뀌어 맞지 않는 이전 결과 {hidden}개는 숨겼습니다.</p>}
      {listError && <p className="text-xs text-rose-700" role="alert">{listError}</p>}
    </div>
  </details>
}
