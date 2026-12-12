import { useRef, useState, type RefObject } from 'react'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { errorMessage, type Api, type LayerBox, type VisualizerPreviewRequest } from '@/lib/api'
import { isTerminal } from '@/lib/jobEvents'
import { frameLoop, timeout } from '@/lib/scheduler'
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
  onMaking?: (making: VisualizerMaking | null) => void
}

interface Shown { key: string; box: LayerBox }
export interface VisualizerMaking { progress: number | null; queued: boolean }
type Making = VisualizerMaking
const MAKE_FAILED = '비주얼라이저 미리보기를 만들지 못했습니다.'
const PLAY_FAILED = '비주얼라이저 미리보기 영상을 재생하지 못했습니다.'

export function makingLabel({ progress, queued }: Making): string {
  if (queued) return '비주얼라이저를 만들 차례를 기다리는 중입니다.'
  return progress === null ? '비주얼라이저를 만드는 중입니다.' : `비주얼라이저를 만드는 중입니다. ${Math.round(progress * 100)}%`
}

class JobFailed extends Error {}

function failureText(error: unknown): string {
  if (!(error instanceof JobFailed)) return errorMessage(error, MAKE_FAILED)
  const detail = error.message.replace(/^실패:\s*/, '').trim()
  return detail || MAKE_FAILED
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => { timeout(resolve, ms, signal) })
}

async function prepare(api: Api, songId: string, request: VisualizerPreviewRequest, signal: AbortSignal, onMaking: (making: Making) => void): Promise<Shown | null> {
  for (;;) {
    const answer = await api.startVisualizerPreview(songId, request, signal)
    if (answer.key === null) return null
    if ('ready' in answer) return { key: answer.key, box: answer.box }
    for (;;) {
      const job = await api.getJob(answer.job_id)
      if (signal.aborted) return null
      if (job.status === 'failed') throw new JobFailed(job.error ?? '')
      if (job.status === 'cancelled') return null
      if (isTerminal(job.status)) break
      onMaking({ progress: job.progress ?? null, queued: job.status === 'queued' })
      await wait(VISUALIZER_POLL_MS, signal)
      if (signal.aborted) return null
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

export function VisualizerLayer({ api, songId, request, revision, audio, playing, position, onMaking }: Props) {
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
  const reportMaking = useLatestRef(onMaking)
  useApplyEffect(() => { reportMaking.current?.(progress) }, [progress, reportMaking])
  useAbortableEffect((signal) => { signal.addEventListener('abort', () => reportMaking.current?.(null)) }, [reportMaking])

  useAbortableEffect((signal) => {
    const body = JSON.parse(input) as VisualizerPreviewRequest
    timeout(() => {
      prepare(api, songId, body, signal, (next) => { if (!signal.aborted) setMaking({ wanted, making: next }) })
        .then((result) => { if (!signal.aborted) setOutcome({ wanted, shown: result, failure: null }) })
        .catch((error: unknown) => { if (!signal.aborted) setOutcome({ wanted, shown: null, failure: failureText(error) }) })
    }, VISUALIZER_DELAY_MS, signal)
    signal.addEventListener('abort', () => { setMaking(null); setOutcome((previous) => previous?.failure ? null : previous) })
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
    {shown && <video ref={video} key={shown.key} data-testid="editor-monitor-visualizer" muted playsInline preload="auto" aria-hidden="true" src={api.visualizerPreviewUrl(songId, shown.key)} onError={() => setUnplayable(shown.key)} onLoadedData={() => setUnplayable((key) => key === shown.key ? null : key)} className="pointer-events-none absolute" style={layerStyle(shown.box)} />}
    {failure && <p role="status" className="absolute left-1 right-1 top-1 max-h-[40%] overflow-y-auto break-words rounded bg-black/80 p-1 text-xs">{failure}</p>}
  </>
}
