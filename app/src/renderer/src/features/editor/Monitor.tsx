import { Button } from '@thewrong/ui'
import { useRef, useState, type RefObject } from 'react'
import { Icon } from '@thewrong/ui/icon'
import type JASSUB from 'jassub'
import { Clapperboard } from '@/components/icons'
import { Spinner } from '@/components/Spinner'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { hasNotes } from '@/features/songs/songLogic'
import { ApiError, type Api, type Song, type TimingUpdate, type VisualizerStyle } from '@/lib/api'
import { frameLoop, timeout } from '@/lib/scheduler'
import { useMonitorFullscreen } from './useMonitorFullscreen'
import { createSubtitleRenderer, type SubtitleFontCache, type SubtitleFonts } from './subtitleRenderer'
import type { MonitorSettings } from './monitorSettings'
import { visualizerOn } from './visualizer'
import { useVisualizerStyle } from '@/features/theme/visualizerStyle'
import { LiveVisualizer } from './live/LiveVisualizer'
import type { PlaybackClock } from './mixerEngine'

const VIDEO_TOLERANCE_SECONDS = 0.08
const seekToClock = (player: HTMLVideoElement, time: number) => { if (!player.seeking && Math.abs(player.currentTime - time) > VIDEO_TOLERANCE_SECONDS) player.currentTime = time }
const STAGE_CLASS = 'relative aspect-video h-full min-h-40 w-auto max-w-full overflow-hidden rounded text-sm'
const FULLSCREEN_STAGE_CLASS = 'relative aspect-video w-[min(100vw,calc(100vh*16/9))] overflow-hidden text-sm'
const FILL_STAGE_CLASS = 'relative aspect-video w-[min(100cqw,calc(100cqh*16/9))] overflow-hidden rounded text-sm'
const STAGE_STYLE = { backgroundColor: '#101418' }
const PREVIEW_DELAY_MS = 150
const LIVE_FAILED = '비주얼라이저 미리보기를 그리지 못했습니다.'

export interface MonitorSource extends SubtitleFonts, Pick<Api, 'previewVideoUrl' | 'previewBackgroundUrl' | 'getVisualizerScene'> {
  previewSubtitles: (...request: Parameters<Api['previewSubtitles']>) => Promise<{ ass: string | null }>
}
export interface MonitorSong extends Pick<Song, 'id' | 'title' | 'artist' | 'has_lyrics' | 'preview_video' | 'note_count'> {
  status: Pick<Song['status'], 'alignment' | 'notes'>
}

interface Props {
  api: MonitorSource
  song: MonitorSong
  settings: MonitorSettings
  draft: TimingUpdate[]
  semitones: number
  audio: RefObject<PlaybackClock | null>
  playing: boolean
  position: number
  reloadKey: string | null
  proxyFailed: boolean
  onRetryProxy?: () => void
  fontCache: SubtitleFontCache
  backgroundRevision?: number
  fill?: boolean
  followVideo?: (player: HTMLVideoElement, time: number, playing: boolean) => void
}

export function MonitorPlaceholder({ busy }: { busy: boolean }) {
  return <div role="status" className={`${STAGE_CLASS} flex items-center justify-center`} style={STAGE_STYLE}>
    {busy ? <Icon name="loader" size={28} aria-hidden="true" className="animate-spin text-white/40" /> : <Clapperboard size={32} aria-hidden="true" className="text-white/20" />}
    <span className="sr-only">{busy ? '미리보기를 준비하는 중' : '아직 미리보기가 없습니다'}</span>
  </div>
}

export function Monitor({ api, song, settings, draft, semitones, audio, playing, position, reloadKey, proxyFailed, onRetryProxy, fontCache, backgroundRevision = 0, fill = false, followVideo = seekToClock }: Props) {
  const stage = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const renderer = useRef<JASSUB | null>(null)
  const liveDraw = useRef<(() => void) | null>(null)
  const liveFailed = useRef(false)
  const sequence = useRef(0)
  const applied = useRef(0)
  const epoch = useRef(0)
  const lastAss = useRef<string | null>(null)
  const rendererBroken = useRef(false)
  const timer = useRef<(() => void) | null>(null)
  const pending = useRef<Parameters<Api['previewSubtitles']>[1] | null>(null)
  const [preview, setPreview] = useState<{ ass: string | null; style: VisualizerStyle } | null>(null)
  const ass = preview?.ass ?? null
  const style = useVisualizerStyle()
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [renderError, setRenderError] = useState<string | null>(null)
  const [liveError, setLiveError] = useState<string | null>(null)
  const [rendererAttempt, setRendererAttempt] = useState(0)
  const frame = useRef<HTMLDivElement>(null)
  const { fullscreen, error: fullscreenError, toggle: toggleFullscreen } = useMonitorFullscreen(frame)
  const notes = hasNotes(song)
  const squareView = notes ? settings.squareView ?? 'off' : 'off'
  const wideView = notes ? settings.wideView ?? 'off' : 'off'
  const visualizer = visualizerOn({ square: squareView, wide: wideView })
  const input = JSON.stringify({ resolution: settings.resolution, box: settings.box, box_opacity: settings.boxOpacity, box_tone: settings.boxTone, background: settings.boxTone === 'auto' ? settings.background : undefined, ruby: settings.ruby, title_card: settings.titleCard, countdown: settings.countdown, square_view: squareView, wide_view: wideView, visualizer_style: style, draft })
  const aligned = song.has_lyrics && song.status.alignment === 'ready'
  const previewable = aligned || Boolean(settings.titleCard) || visualizer
  const toneRevision = settings.boxTone === 'auto' ? backgroundRevision : 0
  const previewDeps = { api, songId: song.id, title: song.title, artist: song.artist, previewable, aligned, input, reloadKey }
  const [seenPreviewDeps, setSeenPreviewDeps] = useState(previewDeps)
  if ((Object.keys(previewDeps) as (keyof typeof previewDeps)[]).some((name) => !Object.is(previewDeps[name], seenPreviewDeps[name]))) {
    setSeenPreviewDeps(previewDeps)
    if (!previewable) { setPreview(null); setPreviewError(null); setRenderError(null) }
  }

  useAbortableEffect((signal) => {
    signal.addEventListener('abort', () => {
      epoch.current += 1
      timer.current?.()
      timer.current = null
    })
  }, [api, song.id, previewable, aligned])
  useApplyEffect(() => {
    if (!previewable) {
      timer.current?.()
      timer.current = null; pending.current = null
      lastAss.current = null; rendererBroken.current = false
      return
    }
    pending.current = JSON.parse(input) as Parameters<Api['previewSubtitles']>[1]
    if (timer.current === null) {
      timer.current = timeout(() => {
        timer.current = null
        const current = pending.current
        if (!current) return
        const requestSequence = ++sequence.current; const requestEpoch = epoch.current
        void Promise.resolve().then(() => api.previewSubtitles(song.id, current)).then((result) => {
          if (requestEpoch !== epoch.current || requestSequence <= applied.current) return
          applied.current = requestSequence; lastAss.current = result.ass
          setPreview({ ass: result.ass, style: current.visualizer_style }); setPreviewError(null)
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
  }, [api, song.id, song.title, song.artist, previewable, aligned, input, reloadKey, toneRevision])

  function drawSubtitles(): void {
    const instance = renderer.current; const player = audio.current; const element = stage.current
    if (!instance || !player || !element) return
    const width = settings.resolution === '1920x1080' ? 1920 : 1280
    const height = settings.resolution === '1920x1080' ? 1080 : 720
    void instance.manualRender({ mediaTime: player.currentTime, width, height, expectedDisplayTime: performance.now() }).catch(() => { rendererBroken.current = true; setRenderError('자막 미리보기를 표시하지 못했습니다.') })
  }
  function drawLive(): void {
    try {
      liveDraw.current?.()
      if (liveFailed.current) { liveFailed.current = false; setLiveError(null) }
    } catch {
      if (!liveFailed.current) { liveFailed.current = true; setLiveError(LIVE_FAILED) }
    }
  }
  function draw(): void {
    drawSubtitles()
    drawLive()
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
      followVideo(player, clock.currentTime, playing)
      if (!playing || document.hidden) player.pause()
      else if (player.paused) void player.play().catch(() => {})
    }
    sync()
    const seeked = () => { if (!playing) sync() }
    player.addEventListener('seeked', seeked)
    if (playing) frameLoop(() => { sync(); drawRef.current() }, signal)
    const visibility = () => { sync(); if (!playing || document.hidden) drawRef.current() }
    document.addEventListener('visibilitychange', visibility)
    signal.addEventListener('abort', () => { document.removeEventListener('visibilitychange', visibility); player.removeEventListener('seeked', seeked); player.pause() })
  }, [api, audio, playing, settings.background, song.preview_video, drawRef, followVideo])
  useAbortableEffect((signal) => {
    if (settings.background === 'source' && song.preview_video === 'ready') return
    if (!playing || document.hidden) drawRef.current()
    if (playing) frameLoop(() => drawRef.current(), signal)
  }, [playing, settings.background, song.preview_video, drawRef])
  useApplyEffect(() => {
    if (playing) return
    const player = video.current; const clock = audio.current
    if (player && clock) followVideo(player, clock.currentTime, false)
    drawRef.current()
  }, [position, ass, audio, playing, drawRef, followVideo])

  return <div ref={frame} className={fullscreen ? 'fixed inset-0 z-50 flex items-center justify-center bg-black' : 'contents'}><div ref={stage} role="region" aria-label="영상 미리보기" data-testid="editor-monitor-stage" className={`${fullscreen ? FULLSCREEN_STAGE_CLASS : fill ? FILL_STAGE_CLASS : STAGE_CLASS} stage group text-white`} style={STAGE_STYLE}>
    {settings.background === 'source' && song.preview_video === 'ready' && <video ref={video} muted playsInline preload="auto" src={api.previewVideoUrl(song.id)} className="absolute inset-0 h-full w-full object-cover object-center" />}
    {settings.background === 'image' && <img key={backgroundRevision} src={api.previewBackgroundUrl(song.id)} alt="" className="absolute inset-0 h-full w-full object-cover object-center" />}
    {settings.background === 'source' && song.preview_video !== 'ready' && <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">{proxyFailed ? <>미리보기 영상을 만들지 못했습니다.<Button type="button" appearance="link" color="inherit" className="focus-visible:ring-white" onClick={onRetryProxy}>미리보기 영상 다시 만들기</Button></> : <span className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />미리보기 영상을 만드는 중입니다.</span>}</div>}
    {visualizer && <LiveVisualizer api={api} songId={song.id} square={squareView} wide={wideView} boxTone={settings.boxTone} background={settings.boxTone === 'auto' ? settings.background : undefined} semitones={semitones} opacity={settings.boxOpacity} revision={`${song.status.notes}:${reloadKey ?? ''}:${toneRevision}`} audio={audio} drawRef={liveDraw} />}
    {previewable && preview !== null && preview.ass !== null && <SubtitleCanvas key={`${song.id}-${preview.style}-${rendererAttempt}`} api={api} ass={preview.ass} style={preview.style} renderer={renderer} stage={stage} fontCache={fontCache} onError={() => { rendererBroken.current = true; setRenderError('자막 미리보기를 표시하지 못했습니다.') }} onReady={() => { rendererBroken.current = false; setRenderError(null); drawRef.current() }} />}
    {((previewable && (previewError || renderError || (visualizer && liveError))) || fullscreenError) && <p role="status" className="absolute bottom-1 left-1 right-1 rounded bg-black/80 p-1 text-xs">{fullscreenError ?? previewError ?? renderError ?? liveError}</p>}
    {!fill && <div className="absolute right-1 top-1 rounded bg-black/50 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100"><IconAction label={fullscreen ? '전체 화면 끝내기' : '전체 화면'} icon={fullscreen ? 'exitFullscreen' : 'fullscreen'} inverse quiet onClick={toggleFullscreen} /></div>}
  </div></div>
}

function SubtitleCanvas({ api, ass, style, renderer, stage, fontCache, onError, onReady }: { api: SubtitleFonts; ass: string; style: VisualizerStyle; renderer: RefObject<JASSUB | null>; stage: RefObject<HTMLDivElement | null>; fontCache: SubtitleFontCache; onError: () => void; onReady: () => void }) {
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
    void createSubtitleRenderer(api, element, { ass: initial, style }, () => { if (!signal.aborted) callbacks.current.onError() }, fontCache, signal).then(async (created) => {
      instance = created
      if (signal.aborted) { await created.destroy(); return }
      renderer.current = created
      if (latest.current !== initial) await created.renderer.setTrack(latest.current)
      const rect = stage.current?.getBoundingClientRect()
      if (rect) await created.resize(true, Math.round(rect.width * (window.devicePixelRatio || 1)), Math.round(rect.height * (window.devicePixelRatio || 1)))
      if (!signal.aborted) callbacks.current.onReady()
    }).catch(() => { if (!signal.aborted) callbacks.current.onError() })
    signal.addEventListener('abort', () => { renderer.current = null; if (instance) void instance.destroy().catch(() => {}); element.remove() })
  }, [api, style, renderer, stage, fontCache, callbacks])
  useAbortableEffect((signal) => {
    latest.current = ass
    const instance = renderer.current
    if (instance) void instance.renderer.setTrack(ass).then(() => { if (!signal.aborted) callbacks.current.onReady() }).catch(() => { if (!signal.aborted) callbacks.current.onError() })
  }, [ass, renderer, callbacks])
  return <div ref={wrapper} className="pointer-events-none absolute inset-0" />
}
