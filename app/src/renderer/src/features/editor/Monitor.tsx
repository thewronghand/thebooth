import { useRef, useState, type RefObject } from 'react'
import type JASSUB from 'jassub'
import { Spinner } from '@/components/Spinner'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { ApiError, type Api, type Song, type TimingUpdate } from '@/lib/api'
import { createSubtitleRenderer, type SubtitleFontCache } from './subtitleRenderer'
import type { MonitorSettings } from './monitorSettings'
import type { PlaybackClock } from './mixerEngine'

const VIDEO_TOLERANCE_SECONDS = 0.08
const PREVIEW_DELAY_MS = 150

interface Props {
  api: Api
  song: Song
  settings: MonitorSettings
  draft: TimingUpdate[]
  audio: RefObject<PlaybackClock | null>
  playing: boolean
  position: number
  reloadKey: string | null
  proxyFailed: boolean
  onRetryProxy?: () => void
  fontCache: SubtitleFontCache
  backgroundRevision?: number
}

export function Monitor({ api, song, settings, draft, audio, playing, position, reloadKey, proxyFailed, onRetryProxy, fontCache, backgroundRevision = 0 }: Props) {
  const stage = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const renderer = useRef<JASSUB | null>(null)
  const sequence = useRef(0)
  const applied = useRef(0)
  const epoch = useRef(0)
  const lastAss = useRef<string | null>(null)
  const rendererBroken = useRef(false)
  const timer = useRef<number | null>(null)
  const pending = useRef<Parameters<Api['previewSubtitles']>[1] | null>(null)
  const [ass, setAss] = useState<string | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [rendererAttempt, setRendererAttempt] = useState(0)
  const input = JSON.stringify({ resolution: settings.resolution, box: settings.box, box_opacity: settings.boxOpacity, ruby: settings.ruby, title_card: settings.titleCard, countdown: settings.countdown, draft })
  const aligned = song.has_lyrics && song.status.alignment === 'ready'
  const previewable = aligned || Boolean(settings.titleCard)
  const previewDeps = { api, songId: song.id, title: song.title, artist: song.artist, previewable, aligned, input, reloadKey }
  const [seenPreviewDeps, setSeenPreviewDeps] = useState(previewDeps)
  if ((Object.keys(previewDeps) as (keyof typeof previewDeps)[]).some((name) => !Object.is(previewDeps[name], seenPreviewDeps[name]))) {
    setSeenPreviewDeps(previewDeps)
    // A previous track must not reappear when a later alignment becomes ready.
    if (!previewable) { setAss(null); setPreviewError(null); setRenderError(null) }
  }

  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => {
      epoch.current += 1
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = null
    })
  }, [api, song.id, previewable, aligned])
  useApplyEffect(() => {
    if (!previewable) {
      if (timer.current !== null) window.clearTimeout(timer.current)
      timer.current = null; pending.current = null
      lastAss.current = null; rendererBroken.current = false
      return
    }
    pending.current = JSON.parse(input) as Parameters<Api['previewSubtitles']>[1]
    if (timer.current === null) {
      timer.current = window.setTimeout(() => {
        timer.current = null
        const current = pending.current
        if (!current) return
        const requestSequence = ++sequence.current; const requestEpoch = epoch.current
        void Promise.resolve().then(() => api.previewSubtitles(song.id, current)).then((result) => {
          if (requestEpoch !== epoch.current || requestSequence <= applied.current) return
          applied.current = requestSequence; lastAss.current = result.ass
          setAss(result.ass); setPreviewError(null)
          if (rendererBroken.current) { rendererBroken.current = false; setRendererAttempt((value) => value + 1) }
          else setRenderError(null)
        }).catch((error: unknown) => {
          if (requestEpoch !== epoch.current || requestSequence <= applied.current) return
          applied.current = requestSequence
          const index = error instanceof ApiError && error.status === 400 ? error.problems.find((item) => item.level === 'error')?.index : undefined
          setPreviewError(index !== undefined && index >= 0 ? `${index + 1}번째 블록을 배치할 수 없습니다.${lastAss.current === null ? '' : ' 마지막 미리보기를 보여 줍니다.'}` : '자막 미리보기를 불러오지 못했습니다.')
        })
      }, PREVIEW_DELAY_MS)
    }
  }, [api, song.id, song.title, song.artist, previewable, aligned, input, reloadKey])

  function draw(): void {
    const instance = renderer.current; const player = audio.current; const element = stage.current
    if (!instance || !player || !element) return
    const width = settings.resolution === '1920x1080' ? 1920 : 1280
    const height = settings.resolution === '1920x1080' ? 1080 : 720
    void instance.manualRender({ mediaTime: player.currentTime, width, height, expectedDisplayTime: performance.now() }).catch(() => { rendererBroken.current = true; setRenderError('자막 미리보기를 표시하지 못했습니다.') })
  }
  const drawRef = useLatestRef(draw)
  useAbortableEffect((signal) => {
    const element = stage.current
    if (!element) return
    const resize = () => {
      const instance = renderer.current
      if (!instance) return
      const rect = element.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1
      void instance.resize(true, Math.round(rect.width * dpr), Math.round(rect.height * dpr)).then(() => drawRef.current()).catch(() => { rendererBroken.current = true; setRenderError('자막 미리보기를 표시하지 못했습니다.') })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    signal.addEventListener('abort', () => observer.disconnect())
  }, [drawRef])
  useAbortableEffect((signal) => {
    const player = video.current
    if (player && !player.getAttribute('src')) player.setAttribute('src', api.previewVideoUrl(song.id))
    signal.addEventListener('abort', () => { if (player) { player.pause(); player.removeAttribute('src'); player.load() } })
  }, [api, settings.background, song.preview_video, song.id])
  useAbortableEffect((signal) => {
    const player = video.current
    if (!player) return
    const sync = () => {
      const clock = audio.current
      if (!clock) return
      if (!player.seeking && Math.abs(player.currentTime - clock.currentTime) > VIDEO_TOLERANCE_SECONDS) player.currentTime = clock.currentTime
      if (!playing || document.hidden) player.pause()
      else if (player.paused) void player.play().catch(() => {})
    }
    sync()
    // 멈춘 상태에서 탐색이 이어지면 앞선 탐색 중에는 맞추기를 건너뛰므로, 탐색이 끝날 때 한 번 더 맞춘다.
    const seeked = () => { if (!playing) sync() }
    player.addEventListener('seeked', seeked)
    let frame = 0
    const tick = () => { if (document.hidden) { player.pause(); return }; sync(); drawRef.current(); frame = window.requestAnimationFrame(tick) }
    if (playing && !document.hidden) frame = window.requestAnimationFrame(tick)
    const visibility = () => { window.cancelAnimationFrame(frame); sync(); if (playing && !document.hidden) frame = window.requestAnimationFrame(tick); else drawRef.current() }
    document.addEventListener('visibilitychange', visibility)
    signal.addEventListener('abort', () => { window.cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', visibility); player.removeEventListener('seeked', seeked); player.pause() })
  }, [api, audio, playing, settings.background, song.preview_video, drawRef])
  useAbortableEffect((signal) => {
    if (settings.background === 'source' && song.preview_video === 'ready') return
    if (!playing || document.hidden) { drawRef.current(); return }
    let frame = 0
    const tick = () => { if (document.hidden) return; drawRef.current(); frame = window.requestAnimationFrame(tick) }
    frame = window.requestAnimationFrame(tick)
    const visibility = () => { window.cancelAnimationFrame(frame); if (!document.hidden) frame = window.requestAnimationFrame(tick) }
    document.addEventListener('visibilitychange', visibility)
    signal.addEventListener('abort', () => { window.cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', visibility) })
  }, [playing, settings.background, song.preview_video, drawRef])
  useApplyEffect(() => {
    // 재생 중에는 위의 rAF 루프가 프레임마다 맞추고 그리므로, 멈춘 상태의 탐색·트랙 교체만 여기서 처리한다.
    if (playing) return
    const player = video.current; const clock = audio.current
    if (player && clock && !player.seeking && Math.abs(player.currentTime - clock.currentTime) > VIDEO_TOLERANCE_SECONDS) player.currentTime = clock.currentTime
    drawRef.current()
  }, [position, ass, audio, playing, drawRef])

  return <div ref={stage} role="region" aria-label="영상 미리보기" data-testid="editor-monitor-stage" className="relative aspect-video h-full min-h-40 w-auto max-w-full overflow-hidden rounded text-sm text-white" style={{ backgroundColor: '#101418' }}>
    {settings.background === 'source' && song.preview_video === 'ready' && <video ref={video} muted playsInline preload="auto" src={api.previewVideoUrl(song.id)} className="absolute inset-0 h-full w-full object-cover object-center" />}
    {settings.background === 'image' && <img key={backgroundRevision} src={api.previewBackgroundUrl(song.id)} alt="" className="absolute inset-0 h-full w-full object-cover object-center" />}
    {settings.background === 'source' && song.preview_video !== 'ready' && <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">{proxyFailed ? <>미리보기 영상을 만들지 못했습니다.<button type="button" className="underline" onClick={onRetryProxy}>미리보기 영상 다시 만들기</button></> : <span className="flex items-center gap-2"><Spinner className="border-white/40 border-t-white" />미리보기 영상을 만드는 중입니다.</span>}</div>}
    {previewable && ass !== null && <SubtitleCanvas key={`${song.id}-${rendererAttempt}`} api={api} ass={ass} renderer={renderer} stage={stage} fontCache={fontCache} onError={() => { rendererBroken.current = true; setRenderError('자막 미리보기를 표시하지 못했습니다.') }} onReady={() => { rendererBroken.current = false; setRenderError(null); drawRef.current() }} />}
    {previewable && (previewError || renderError) && <p role="status" className="absolute bottom-1 left-1 right-1 rounded bg-black/80 p-1 text-xs">{previewError ?? renderError}</p>}
  </div>
}

function SubtitleCanvas({ api, ass, renderer, stage, fontCache, onError, onReady }: { api: Api; ass: string; renderer: RefObject<JASSUB | null>; stage: RefObject<HTMLDivElement | null>; fontCache: SubtitleFontCache; onError: () => void; onReady: () => void }) {
  const wrapper = useRef<HTMLDivElement>(null)
  const latest = useRef(ass)
  const callbacks = useLatestRef({ onError, onReady })
  useAbortableEffect((signal) => {
    const host = wrapper.current
    if (!host) return
    const element = document.createElement('canvas')
    element.dataset.testid = 'editor-monitor-subtitles'
    element.className = 'h-full w-full'
    host.appendChild(element)
    let instance: JASSUB | null = null
    const initial = latest.current
    void createSubtitleRenderer(api, element, initial, () => { if (!signal.aborted) callbacks.current.onError() }, fontCache, signal).then(async (created) => {
      instance = created
      if (signal.aborted) { await created.destroy(); return }
      renderer.current = created
      if (latest.current !== initial) await created.renderer.setTrack(latest.current)
      const rect = stage.current?.getBoundingClientRect()
      if (rect) await created.resize(true, Math.round(rect.width * (window.devicePixelRatio || 1)), Math.round(rect.height * (window.devicePixelRatio || 1)))
      if (!signal.aborted) callbacks.current.onReady()
    }).catch(() => { if (!signal.aborted) callbacks.current.onError() })
    signal.addEventListener('abort', () => { renderer.current = null; if (instance) void instance.destroy().catch(() => {}); element.remove() })
  }, [api, renderer, stage, fontCache, callbacks])
  useAbortableEffect((signal) => {
    latest.current = ass
    const instance = renderer.current
    if (instance) void instance.renderer.setTrack(ass).then(() => { if (!signal.aborted) callbacks.current.onReady() }).catch(() => { if (!signal.aborted) callbacks.current.onError() })
  }, [ass, renderer, callbacks])
  return <div ref={wrapper} className="pointer-events-none absolute inset-0" />
}
