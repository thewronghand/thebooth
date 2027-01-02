import { Button, Radio, Tooltip } from '@thewrong/ui'
import { Icon } from '@thewrong/ui/icon'
import { useId, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { ReasonButton } from '@/components/ReasonButton'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { Api, Model, Song } from '@/lib/api'
import { SeekBar } from './SeekBar'
import { formatTime } from './timeFormat'
import { pending, visible, type TasteListen } from './tastePlayer'
import { centis, segmentOf, TASTE_SECONDS, tasteWindow } from './tasteSegment'
import { useTastePlayer, useTastePlayhead, useTasteSeek, type TastePlayer } from './useTastePlayer'
import { useTasteQueue, type TasteRow } from './useTasteQueue'
import { useTasteSource, type TasteSource } from './useTasteSource'

const listenLabel: Record<TasteListen, string> = { mr: 'MR', vocals: '보컬', source: '원곡' }

interface Props {
  api: Api
  song: Song
  models: Model[] | null
  selectedModel: string
  position: number
  duration: number
  generateLock?: string | null
  onBeforePlay: () => void
  ref?: Ref<TasteCommands>
}

export interface TasteCommands {
  selectModel: (model: string) => void
  stop: () => void
  cancel: () => void
}

interface Generate { noteId: string; at: number | null; usable: boolean; lock: string | null; onGenerate: () => void }

function sourcePart(source: TasteSource, queue: ReturnType<typeof useTasteQueue>, { noteId, at, usable, lock, onGenerate }: Generate) {
  const start = Math.floor(source.position)
  const tooLate = source.duration > 0 && start > source.duration - 5
  const noStart = source.failed && source.duration <= 0
  const bar = tasteWindow(start, source.duration)
  const generatable = at !== null && usable && lock === null
  return <div className="space-y-1">
    <div className="flex items-center gap-2">
      {source.playing
        ? <Tooltip content="원곡 일시정지"><Button size="small" variant="secondary" appearance="outlined" aria-label="원곡 일시정지" onClick={source.pause}><Icon name="pause" size={16} aria-hidden="true" /></Button></Tooltip>
        : <Tooltip content="원곡 재생"><Button size="small" variant="secondary" appearance="outlined" aria-label="원곡 재생" disabled={source.failed} aria-describedby={source.failed ? noteId : undefined} onClick={source.play}><Icon name="play" size={16} aria-hidden="true" /></Button></Tooltip>}
      <div className="min-w-32 flex-1">
        <div className="taste-range relative mx-2 h-1.5" aria-hidden="true">
          {bar && <div data-taste-window className="absolute inset-y-0 rounded-full bg-amber-400" style={{ left: `${bar.left}%`, width: `${bar.width}%` }} />}
        </div>
        <SeekBar label="원곡 재생 위치" position={source.position} duration={source.duration} onBegin={source.beginSeek} onMove={source.moveSeek} onEnd={source.endSeek} />
      </div>
      <span className="shrink-0 tabular-nums text-slate-600">{formatTime(source.position)} / {formatTime(source.duration)}</span>
      {queue.working
        ? <ReasonButton size="small" variant="danger" appearance="outlined" disabled={queue.cancelling} onClick={() => void queue.cancel()}>{queue.cancelling ? '취소하는 중…' : '맛보기 취소'}</ReasonButton>
        : <ReasonButton size="small" aria-label={`여기서부터 ${TASTE_SECONDS}초 맛보기 생성`} disabled={!generatable} reason={lock ?? (tooLate ? '곡 끝에서 5초 이상 앞에서 시작해 주세요.' : null)} onClick={onGenerate}>생성</ReasonButton>}
    </div>
    <p id={noStart ? noteId : undefined} className="min-h-4 text-xs text-slate-500">{noStart ? '원곡을 읽지 못해 맛보기 시작 위치를 정할 수 없어요.' : tooLate ? null : `여기서부터 ${TASTE_SECONDS}초: ${formatTime(start)} ~ ${formatTime(source.duration > 0 ? Math.min(source.duration, start + TASTE_SECONDS) : start + TASTE_SECONDS)}`}</p>
    {source.failed && !noStart && <p id={noteId} className="text-xs text-rose-700">원곡을 읽지 못해 위 원곡 플레이어로는 들을 수 없어요. 맛보기 생성은 할 수 있어요.</p>}
    {source.error && <p className="text-xs text-rose-700" role="alert">{source.error}</p>}
  </div>
}

interface Result { row: TasteRow | undefined; start: number | null; length: number; position: number; locked: string | null }

function resultPart({ player, dispatch, pause, choose }: Pick<TastePlayer, 'player' | 'dispatch' | 'pause' | 'choose'>, { row, start, length, position, locked }: Result, seek: ReturnType<typeof useTasteSeek>) {
  const shown = visible(player)
  const waiting = pending(player)
  const ready = player.valid.length > 0
  const pendingLabel = waiting && `${listenLabel[waiting.listen]} 불러오는 중…`
  const rowLabel = row && (row.status === 'waiting' ? '대기' : row.status === 'running' ? '진행 중' : row.status === 'done' ? '완료' : row.status === 'cancelled' ? '취소됨' : '실패')
  const progressLabel = row?.status === 'running' && row.progress !== null ? `${Math.round(row.progress * 100)}%` : null
  const statusEmpty = !rowLabel && !pendingLabel && !progressLabel
  const resultIdle = player.phase.kind === 'idle'
  return <section aria-label="맛보기 결과" className="space-y-2 rounded-lg bg-slate-50 p-3">
    {start !== null && <p data-taste-range className="text-xs font-semibold text-slate-600">{`${formatTime(start)}부터 ${Number(length.toFixed(1))}초`}</p>}
    <div className="flex items-center gap-2">
      {resultIdle
        ? <IconAction label="맛보기 결과 재생" icon="play" disabled={!ready} reason={locked} onClick={() => dispatch({ type: 'play' })} />
        : <IconAction label="맛보기 결과 일시정지" icon="pause" onClick={pause} />}
      <div className="min-w-32 flex-1"><SeekBar label="맛보기 결과 재생 위치" position={position} duration={length} disabled={!ready} onBegin={seek.begin} onMove={seek.move} onEnd={seek.end} /></div>
      <span className="shrink-0 tabular-nums text-slate-600" aria-label="맛보기 결과 재생 시간">{formatTime(position)} / {formatTime(length)}</span>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <fieldset><legend className="sr-only">들을 소리</legend><Radio.Group className="flex flex-wrap gap-3">
        <Radio.Item name="taste-listen" value="mr" checked={ready && shown.listen === 'mr'} disabled={!ready} onChange={() => choose('mr')}>MR</Radio.Item>
        <Radio.Item name="taste-listen" value="vocals" checked={ready && shown.listen === 'vocals'} disabled={!ready} onChange={() => choose('vocals')}>보컬</Radio.Item>
        <Radio.Item name="taste-listen" value="source" checked={ready && shown.listen === 'source'} disabled={!ready} onChange={() => choose('source')}>원곡</Radio.Item>
      </Radio.Group></fieldset>
      <Button size="small" variant="secondary" appearance={player.loop ? 'filled' : 'outlined'} aria-label="맛보기 반복" aria-pressed={player.loop} disabled={!ready} onClick={() => dispatch({ type: 'toggleLoop' })}>반복 {player.loop ? '켬' : '끔'}</Button>
    </div>
    {/* 외부 제약: 스크린 리더는 새로 생긴 live region을 읽지 않을 수 있다. */}
    <div data-taste-status-row className={`flex flex-wrap gap-2 text-xs text-slate-600${statusEmpty ? ' m-0' : ''}`}>
      <p role="status" className="flex flex-wrap gap-2">{rowLabel && <span data-taste-status>{rowLabel}</span>}{pendingLabel && <span>{pendingLabel}</span>}</p>
      {progressLabel && <span data-taste-progress className="tabular-nums">{progressLabel}</span>}
    </div>
    {row?.status === 'failed' && row.error && <p className="text-xs text-rose-700" role="alert">{row.error}</p>}
    {player.error && <p className="text-xs text-rose-700" role="alert">{player.error}</p>}
  </section>
}

export function TastePanel({ api, song, models, selectedModel, position, duration, generateLock = null, onBeforePlay, ref }: Props) {
  const noteId = useId()
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [segment, setSegment] = useState<number | null>(null)
  const result = useTastePlayer(api, song, selectedModel, () => { audioRef.current?.pause(); onBeforePlay() })
  const { player, engineRef, dispatch, reload, selectModel, stop } = result
  const seek = useTasteSeek(result)
  const queue = useTasteQueue(api, song, result)
  useAbortableEffect((signal) => { void reload(signal) }, [api, song.id, reload])
  const source = useTasteSource(api, song, { audioRef, position, duration, beforePlay: () => { onBeforePlay(); stop() } })
  const cancelQueue = useLatestRef(queue.cancel)
  useImperativeHandle(ref, () => ({ selectModel, stop: () => { audioRef.current?.pause(); stop() }, cancel: () => void cancelQueue.current() }), [selectModel, stop, cancelQueue])
  useAbortableEffect((signal) => { signal.addEventListener('abort', () => dispatch({ type: 'close' })) }, [dispatch])
  const playing = player.phase.kind === 'playing'
  const playhead = useTastePlayhead(engineRef, playing)

  const generateAt = source.failed && source.duration <= 0 ? null : segmentOf(Math.floor(source.position), source.duration)
  const usable = models?.some((model) => model.id === selectedModel && model.purpose === 'vocal-separation' && model.installed && model.supported) ?? false
  const segmentLength = segment === null ? 0 : source.duration > 0 ? Math.min(TASTE_SECONDS, source.duration - segment) : TASTE_SECONDS
  function generate(): void {
    if (generateAt === null || !usable || generateLock !== null) return
    onBeforePlay()
    setSegment(generateAt)
    if (segment === null || centis(segment) !== centis(generateAt)) result.changeSegment(centis(generateAt) / 100)
    queue.enqueue({ modelId: selectedModel, start: generateAt })
  }
  const locked = player.phase.kind !== 'idle' || player.valid.length > 0 || (segment !== null && queue.working) ? null : segment === null ? '먼저 [생성]을 눌러 주세요.' : '이 구간을 지금 고른 모델로 만든 결과가 없어요.'

  return <section aria-labelledby="make-taste" className="space-y-3 text-sm">
    <h3 id="make-taste" className="font-semibold">맛보기</h3>
    {sourcePart(source, queue, { noteId, at: generateAt, usable, lock: generateLock, onGenerate: generate })}
    {resultPart(result, {
      row: segment === null ? undefined : queue.rowAt(selectedModel, segment), start: segment, length: segmentLength,
      position: seek.drag ?? (playing ? playhead : player.position), locked
    }, seek)}
    {result.listError && <p className="text-xs text-rose-700" role="alert">{result.listError}</p>}
  </section>
}
