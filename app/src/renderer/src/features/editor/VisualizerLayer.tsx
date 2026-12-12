import { useRef, useState, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import type { Api, LayerBox, VisualizerPreviewRequest } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'
import { frameLoop, timeout } from '@/lib/scheduler'
import { Spinner } from '@/components/Spinner'
import type { PlaybackClock } from './mixerEngine'

export const VISUALIZER_DELAY_MS = 300
export const VISUALIZER_POLL_MS = 400
const VIDEO_TOLERANCE_SECONDS = 0.08
const END_MARGIN_SECONDS = 0.05
const STAGE_WIDTH = 1280
const STAGE_HEIGHT = 720

interface Props {
  api: Api
  songId: string
  request: VisualizerPreviewRequest
  revision: string
  audio: RefObject<PlaybackClock | null>
  playing: boolean
  position: number
}

interface Shown { key: string; box: LayerBox }
type Making = { progress: number | null; queued: boolean }
const MAKE_FAILED = '비주얼라이저 미리보기를 만들지 못했습니다.'
const PLAY_FAILED = '비주얼라이저 미리보기 영상을 재생하지 못했습니다.'

export function makingLabel({ progress, queued }: Making): string {
  if (queued) return '비주얼라이저를 만들 차례를 기다리는 중입니다.'
  return `비주얼라이저를 만드는 중입니다${progress === null ? '.' : ` ${Math.round(progress * 100)}%`}`
}

function failureText(error: unknown): string {
  const detail = error instanceof Error ? error.message.trim() : ''
  return detail ? `${MAKE_FAILED} ${detail}` : MAKE_FAILED
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => { timeout(resolve, ms, signal) })
}

async function prepare(api: Api, songId: string, request: VisualizerPreviewRequest, signal: AbortSignal, onMaking: (making: Making) => void): Promise<Shown | null> {
  for (;;) {
    const answer = await api.startVisualizerPreview(songId, request, signal)
    if (answer.key === null) return null
    if ('ready' in answer) return { key: answer.key, box: answer.box }
    onMaking({ progress: null, queued: false })
    for (;;) {
      await wait(VISUALIZER_POLL_MS, signal)
      if (signal.aborted) return null
      const job = await api.getJob(answer.job_id)
      onMaking({ progress: job.progress ?? null, queued: job.status === 'queued' })
      if (job.status === 'failed') throw new Error(job.error ?? '')
      if (job.status === 'cancelled') return null
      if (isTerminal(job.status)) break
    }
    if (signal.aborted) return null
  }
}

function pastEnd(player: HTMLVideoElement, moment: number): boolean {
  return Number.isFinite(player.duration) && moment >= player.duration - END_MARGIN_SECONDS
}

export function layerStyle(box: LayerBox): { left: string; top: string; width: string; height: string } {
  const percent = (value: number, total: number) => `${value / total * 100}%`
  return { left: percent(box[0], STAGE_WIDTH), top: percent(box[1], STAGE_HEIGHT), width: percent(box[2] - box[0], STAGE_WIDTH), height: percent(box[3] - box[1], STAGE_HEIGHT) }
}

export function VisualizerLayer({ api, songId, request, revision, audio, playing, position }: Props) {
  const video = useRef<HTMLVideoElement>(null)
  const input = JSON.stringify(request)
  const latestRequest = useLatestRef(request)
  const wanted = `${songId}\n${revision}\n${input}`
  const [outcome, setOutcome] = useState<{ wanted: string; shown: Shown | null; failure: string | null } | null>(null)
  const [making, setMaking] = useState<{ wanted: string; making: Making } | null>(null)
  const [unplayable, setUnplayable] = useState<string | null>(null)
  const current = outcome?.wanted === wanted ? outcome : null
  const shown = current?.shown ?? null
  const failure = shown && unplayable === shown.key ? PLAY_FAILED : current?.failure ?? null
  const progress = !current && making?.wanted === wanted ? making.making : null

  useAbortableEffect((signal) => {
    const body = JSON.parse(input) as VisualizerPreviewRequest
    timeout(() => {
      prepare(api, songId, body, signal, (next) => { if (!signal.aborted) setMaking({ wanted, making: next }) })
        .then((result) => { if (!signal.aborted) setOutcome({ wanted, shown: result, failure: null }) })
        .catch((error: unknown) => { if (!signal.aborted) setOutcome({ wanted, shown: null, failure: failureText(error) }) })
    }, VISUALIZER_DELAY_MS, signal)
  }, [api, songId, input, wanted])

  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => {
      const off = { ...latestRequest.current, square_view: 'off' as const, wide_view: 'off' as const }
      void Promise.resolve().then(() => api.startVisualizerPreview(songId, off)).catch(() => {})
    })
  }, [api, songId, latestRequest])

  useAbortableEffect((signal) => {
    const player = video.current
    if (!player || !shown) return
    const sync = () => {
      const clock = audio.current
      if (!clock) return
      if (pastEnd(player, clock.currentTime)) { if (!player.paused) player.pause(); return }
      if (!player.seeking && Math.abs(player.currentTime - clock.currentTime) > VIDEO_TOLERANCE_SECONDS) player.currentTime = clock.currentTime
      if (!playing || document.hidden) player.pause()
      else if (player.paused) void player.play().catch(() => {})
    }
    sync()
    if (playing) frameLoop(sync, signal)
    signal.addEventListener('abort', () => player.pause())
  }, [audio, playing, shown])

  useApplyEffect(() => {
    const player = video.current; const clock = audio.current
    if (playing || !player || !clock || player.seeking || pastEnd(player, clock.currentTime)) return
    if (Math.abs(player.currentTime - clock.currentTime) > VIDEO_TOLERANCE_SECONDS) player.currentTime = clock.currentTime
  }, [position, audio, playing, shown])

  return <>
    {shown && <video ref={video} key={shown.key} data-testid="editor-monitor-visualizer" muted playsInline preload="auto" aria-hidden="true" src={api.visualizerPreviewUrl(songId, shown.key)} onError={() => setUnplayable(shown.key)} className="pointer-events-none absolute" style={layerStyle(shown.box)} />}
    {progress && <p role="status" className="absolute left-1 top-1 flex items-center gap-2 rounded bg-black/60 p-1 text-xs"><Spinner className="[--color-primary-fg:white]" />{makingLabel(progress)}</p>}
    {failure && <p role="status" className="absolute left-1 right-1 top-1 rounded bg-black/80 p-1 text-xs">{failure}</p>}
  </>
}
