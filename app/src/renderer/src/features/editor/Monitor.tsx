import { Button } from '@thewrong/ui'
import { useCallback, useRef, useState, type RefObject } from 'react'
import { Icon } from '@thewrong/ui/icon'
import type JASSUB from 'jassub'
import { Clapperboard } from '@/components/icons'
import { Spinner } from '@/components/Spinner'
import { IconAction } from '@/features/songs/IconAction'
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useLatestRef } from '@/hooks/useLatestRef'
import { hasNotes } from '@/features/songs/songLogic'
import type { AnyLayout, Api, SceneLayout, Song, TimingUpdate, VisualizerStyle } from '@/lib/api'
import { frameLoop, nextFrame } from '@/lib/scheduler'
import { stageSize } from './live/scene'
import { useMonitorFullscreen } from './useMonitorFullscreen'
import { createSubtitleRenderer, type SubtitleFontCache, type SubtitleFonts } from './subtitleRenderer'
import { drawnSources, splitLayout, type MonitorSettings } from './monitorSettings'
import { PictureCloseup, VideoEcho } from './PictureCloseup'
import { boxPlace, framePlace, picturePlace } from './picturePlace'
import { PickButtons } from './PickButtons'
import type { PickedArea } from './useAreaPick'
import { filledSlots, screenFiles, withoutFilledViews, type SlotFiles, type SlotRecords } from './slotMedia'
import { SlotMediaView, type SlotPlayers } from './SlotMediaView'
import { useTrackerScreen } from './useTrackerScreen'
import { useSteadyPreview, type SceneArrival } from './useSteadyPreview'
import { isUpright } from './uprightLayout'
import { useSubtitlePreview, type SubtitleSong, type SubtitleSource } from './useSubtitlePreview'
import { splitViews, visualizerOn } from './visualizer'
import { createVideoFollower } from './videoFollower'
import { LiveVisualizer, type ShownScene } from './live/LiveVisualizer'
import type { PlaybackClock } from './mixerEngine'

const JUMP_SECONDS = 0.08
const STAGE_CLASS = 'relative h-full min-h-40 w-auto max-w-full overflow-hidden rounded text-sm'
const LANDSCAPE = { stage: `${STAGE_CLASS} aspect-video`, fullscreen: 'relative aspect-video w-[min(100vw,calc(100vh*16/9))] overflow-hidden text-sm', fill: 'relative aspect-video w-[min(100cqw,calc(100cqh*16/9))] overflow-hidden rounded text-sm' }
const PORTRAIT = { stage: `${STAGE_CLASS} aspect-[6/13]`, fullscreen: 'relative aspect-[6/13] w-[min(100vw,calc(100vh*6/13))] overflow-hidden text-sm', fill: 'relative aspect-[6/13] w-[min(100cqw,calc(100cqh*6/13))] overflow-hidden text-sm' }
const STAGE_STYLE = { backgroundColor: '#101418' }
const LIVE_FAILED = '비주얼라이저 미리보기를 그리지 못했습니다.'

export interface MonitorSource extends SubtitleSource, SubtitleFonts, Pick<Api, 'previewVideoUrl' | 'previewBackgroundUrl' | 'getVisualizerScene' | 'slotMediaUrl'> {}
export interface MonitorSong extends SubtitleSong, SlotRecords, Pick<Song, 'preview_video' | 'note_count'> {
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
  proxyWaiting?: boolean
  onRetryProxy?: () => void
  fontCache: SubtitleFontCache
  backgroundRevision?: number
  canvas?: string
  fill?: boolean
  still?: boolean
  onPick?: (area: PickedArea) => void
  followVideo?: (player: HTMLVideoElement, time: number, playing: boolean) => void
}

function stageColor(shown: { layout?: SceneLayout; style: VisualizerStyle } | null, before: { layout?: SceneLayout; style: VisualizerStyle } | null, canvas: string | undefined, failed: boolean): { backgroundColor?: string } {
  const drawn = shown ?? before
  if (drawn?.layout) return { backgroundColor: drawn.layout.canvas[drawn.style] }
  if (shown || (failed && !canvas)) return STAGE_STYLE
  return { backgroundColor: canvas }
}

const backdropRevision = (files: SlotFiles): string => filledSlots(files).map((slot) => `:${files[slot]?.filename}`).join('')

export function MonitorPlaceholder({ busy }: { busy: boolean }) {
  return <div role="status" className={`${LANDSCAPE.stage} flex items-center justify-center`} style={STAGE_STYLE}>
    {busy ? <Icon name="loader" size={28} aria-hidden="true" className="animate-spin text-white/40" /> : <Clapperboard size={32} aria-hidden="true" className="text-white/20" />}
    <span className="sr-only">{busy ? '미리보기를 준비하는 중' : '아직 미리보기가 없습니다'}</span>
  </div>
}

export function Monitor({ api, song, settings, draft, semitones, audio, playing, position, reloadKey, proxyFailed, proxyWaiting = false, onRetryProxy, fontCache, backgroundRevision = 0, canvas, fill = false, still = false, onPick, followVideo: givenFollower }: Props) {
  const [ownFollower] = useState(() => createVideoFollower({ jumpSeconds: JUMP_SECONDS }))
  const followVideo = givenFollower ?? ownFollower
  const stage = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const renderer = useRef<JASSUB | null>(null)
  const liveDraw = useRef<(() => void) | null>(null)
  const liveFailed = useRef(false)
  const [liveError, setLiveError] = useState<string | null>(null)
  const frame = useRef<HTMLDivElement>(null)
  const { fullscreen, error: fullscreenError, toggle: toggleFullscreen } = useMonitorFullscreen(frame)
  const notes = hasNotes(song)
  const layout = splitLayout(settings)
  const upright = isUpright(layout)
  const { covers, backdrops } = screenFiles(layout, song, notes ? { square: settings.squareView, second: settings.secondView, third: settings.thirdView, fourth: settings.fourthView, fifth: settings.fifthView, sixth: settings.sixthView } : {})
  const slotPlayers = useRef<SlotPlayers>(new Map())
  const trackers = useTrackerScreen(backdrops, settings.trackerColors, slotPlayers)
  const seen = withoutFilledViews(settings, covers)
  const squareView = notes ? seen.squareView ?? 'off' : 'off'
  const wideView = notes ? seen.wideView ?? 'off' : 'off'
  const split = splitViews(notes ? layout : undefined, { second_view: seen.secondView, third_view: seen.thirdView, fourth_view: seen.fourthView, fifth_view: seen.fifthView, sixth_view: seen.sixthView })
  const heard = { ...split, sources: drawnSources(seen) }
  const views = { square: squareView, wide: wideView, ...split }
  const visualizer = visualizerOn(views)
  const toneRevision = settings.boxTone === 'auto' ? backgroundRevision : 0
  const live = visualizer || (onPick !== undefined && notes && layout !== undefined)
  const [arrival, setArrival] = useState<SceneArrival>(null)
  const [scene, setScene] = useState<ShownScene | null>(null)
  const { preview: receivedPreview, previewable, error: previewError, rendererAttempt, markBroken, markReady } = useSubtitlePreview(api, { song, settings, views, media: upright ? filledSlots({ ...covers, ...backdrops }) : [], draft, reloadKey, toneRevision })
  const latestPreview = useSteadyPreview(receivedPreview, { waiting: live && !fill, arrival })
  const preview = latestPreview && isUpright(latestPreview.layout?.name) === upright ? latestPreview : null
  const ass = preview?.ass ?? null
  const shown = preview?.layout
  const words = JSON.stringify(preview?.words)
  const place = picturePlace(shown, layout !== undefined && preview === null && previewError === null)
  const closeup = shown?.media?.closeup && covers.closeup ? undefined : shown?.closeup
  const videoReady = settings.background === 'source' && song.preview_video === 'ready'
  const cut = still && upright ? preview?.frame : undefined
  const seekStill = still ? { at: position, onSeeked: () => void drawRef.current() } : undefined
  const stageStyle = layout || shown ? stageColor(preview, latestPreview, canvas, previewError !== null) : STAGE_STYLE

  async function drawSubtitles(): Promise<void> {
    const instance = renderer.current; const player = audio.current; const element = stage.current
    if (!instance || !player || !element) return
    const factor = settings.resolution === '1920x1080' ? 1.5 : 1
    const [width, height] = stageSize(layout).map((length) => length * factor)
    await instance.manualRender({ mediaTime: player.currentTime, width, height, expectedDisplayTime: performance.now() }).catch(markBroken)
  }
  const drawLive = useCallback((): void => {
    try {
      liveDraw.current?.()
      if (liveFailed.current) { liveFailed.current = false; setLiveError(null) }
    } catch {
      if (!liveFailed.current) { liveFailed.current = true; setLiveError(LIVE_FAILED) }
    }
  }, [])
  function draw(): Promise<void> {
    const subtitles = drawSubtitles()
    drawLive()
    return subtitles
  }
  const drawRef = useLatestRef(draw)
  useAbortableEffect((signal) => {
    const element = stage.current
    if (!element) return
    const resize = () => {
      const instance = renderer.current
      if (!instance) return
      const rect = element.getBoundingClientRect(); const dpr = window.devicePixelRatio || 1
      void instance.resize(true, Math.round(rect.width * dpr), Math.round(rect.height * dpr)).then(() => drawRef.current()).catch(markBroken)
    }
    const observer = new ResizeObserver(resize)
    observer.observe(element)
    signal.addEventListener('abort', () => observer.disconnect())
  }, [drawRef, markBroken])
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

  const shapes = upright ? PORTRAIT : LANDSCAPE
  return <div ref={frame} data-stage-full={fullscreen ? '' : undefined} className={fullscreen ? 'fixed inset-0 z-50 flex items-center justify-center bg-black' : cut ? 'relative h-full w-full overflow-hidden' : 'contents'} style={cut && stageStyle}><div ref={stage} role="region" aria-label="영상 미리보기" data-testid="editor-monitor-stage" className={`${fullscreen ? shapes.fullscreen : cut ? 'absolute overflow-hidden text-sm' : fill ? shapes.fill : shapes.stage} stage group text-white`} style={cut ? { ...stageStyle, ...framePlace(cut, shown?.name) } : stageStyle}>
    {videoReady && <video ref={video} muted playsInline preload="auto" src={api.previewVideoUrl(song.id)} className="absolute inset-0 h-full w-full object-cover object-center" style={place} />}
    {settings.background === 'image' && <img key={backgroundRevision} src={api.previewBackgroundUrl(song.id)} alt="" className="absolute inset-0 h-full w-full object-cover object-center" style={place} />}
    {closeup && settings.background === 'image' && <PictureCloseup closeup={closeup} layout={shown?.name}>{(className, style) => <img key={backgroundRevision} src={api.previewBackgroundUrl(song.id)} alt="" className={className} style={style} />}</PictureCloseup>}
    {closeup && settings.background === 'source' && <PictureCloseup closeup={closeup} layout={shown?.name} {...STAGE_STYLE}>{(className, style) => videoReady && <VideoEcho video={video} className={className} style={style} />}</PictureCloseup>}
    {settings.background === 'source' && song.preview_video !== 'ready' && <div className={`absolute inset-0 flex flex-col items-center justify-center gap-2 ${shown ? 'text-center text-xs [&_button]:whitespace-normal' : ''}`} style={{ ...(shown?.picture && boxPlace(shown.picture, shown.name)), ...STAGE_STYLE }}><div className={`flex flex-col items-center gap-2 ${shown?.ruled ? 'relative z-10 bg-inherit' : onPick ? 'relative z-10' : ''}`}>{proxyFailed ? <>미리보기 영상을 만들지 못했습니다.<Button type="button" appearance="link" color="inherit" className="focus-visible:ring-white" onClick={onRetryProxy}>미리보기 영상 다시 만들기</Button></> : <span className="flex items-center gap-2"><Spinner className="[--color-primary-fg:white]" />{proxyWaiting ? '영상 처리 도구를 받는 중입니다.' : '미리보기 영상을 만드는 중입니다.'}</span>}</div></div>}
    {filledSlots(backdrops).length > 0 && <SlotMediaView api={api} songId={song.id} files={backdrops} places={upright ? shown?.media : scene?.data.boxes} layout={shown?.name} playing={playing} players={slotPlayers} still={seekStill} />}
    {live && <LiveVisualizer api={api} songId={song.id} square={squareView} wide={wideView} split={heard} layout={layout} shownLayout={shown?.name} slots={preview?.areas?.slots} boxTone={settings.boxTone} background={settings.boxTone === 'auto' || layout ? settings.background : undefined} semitones={semitones} opacity={settings.boxOpacity} theme={settings.screenTheme} dots={settings.screenDots} outlinesOff={settings.outlinesOff} words={words} revision={`${song.status.notes}:${reloadKey ?? ''}:${toneRevision}${backdropRevision(backdrops)}`} trackers={trackers} audio={audio} drawRef={liveDraw} redraw={drawLive} onArrival={fill ? undefined : setArrival} onShown={setScene} />}
    <SlotMediaView api={api} songId={song.id} files={covers} places={shown?.media} layout={shown?.name} playing={playing} still={seekStill} />
    {previewable && latestPreview !== null && latestPreview.ass !== null && <SubtitleCanvas key={`${song.id}-${latestPreview.style}-${rendererAttempt}`} api={api} ass={latestPreview.ass} layout={latestPreview.layout?.name} stale={preview === null} style={latestPreview.style} renderer={renderer} stage={stage} fontCache={fontCache} onError={markBroken} onReady={() => { markReady(); return drawRef.current() }} />}
    {onPick && !fullscreen && <PickButtons areas={preview?.areas} layout={preview ? shown?.name : layout} scene={scene} files={upright ? covers : undefined} onPick={onPick} />}
    {((previewable && (previewError || (visualizer && liveError))) || fullscreenError) && <p role="status" className={`absolute ${cut ? 'bottom-[5%]' : 'bottom-1'} left-1 right-1 rounded bg-black/80 p-1 text-xs`}>{fullscreenError ?? previewError ?? liveError}</p>}
    {!fill && <div className="absolute right-1 top-1 z-10 rounded bg-black/50 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100"><IconAction label={fullscreen ? '전체 화면 끝내기' : '전체 화면'} icon={fullscreen ? 'exitFullscreen' : 'fullscreen'} inverse quiet onClick={toggleFullscreen} /></div>}
  </div></div>
}

function SubtitleCanvas({ api, ass, layout, stale, style, renderer, stage, fontCache, onError, onReady }: { api: SubtitleFonts; ass: string; layout?: AnyLayout; stale: boolean; style: VisualizerStyle; renderer: RefObject<JASSUB | null>; stage: RefObject<HTMLDivElement | null>; fontCache: SubtitleFontCache; onError: () => void; onReady: () => Promise<void> }) {
  const wrapper = useRef<HTMLDivElement>(null)
  const latest = useRef({ ass, layout })
  const [drawn, setDrawn] = useState(layout)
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
    void createSubtitleRenderer(api, element, { ass: initial.ass, style }, () => { if (!signal.aborted) callbacks.current.onError() }, fontCache, signal).then(async (created) => {
      instance = created
      if (signal.aborted) { await created.destroy(); return }
      renderer.current = created
      if (latest.current.ass !== initial.ass) await created.renderer.setTrack(latest.current.ass)
      const rect = stage.current?.getBoundingClientRect()
      if (rect) await created.resize(true, Math.round(rect.width * (window.devicePixelRatio || 1)), Math.round(rect.height * (window.devicePixelRatio || 1)))
      if (!signal.aborted) { setDrawn(latest.current.layout); void callbacks.current.onReady() }
    }).catch(() => { if (!signal.aborted) callbacks.current.onError() })
    signal.addEventListener('abort', () => { renderer.current = null; if (instance) void instance.destroy().catch(() => {}); element.remove() })
  }, [api, style, renderer, stage, fontCache, callbacks])
  useAbortableEffect((signal) => {
    latest.current = { ass, layout }
    const instance = renderer.current
    if (instance) void instance.renderer.setTrack(ass).then(async () => { if (signal.aborted) return; await callbacks.current.onReady(); if (!signal.aborted) nextFrame(() => nextFrame(() => setDrawn(layout), signal), signal) }).catch(() => { if (!signal.aborted) callbacks.current.onError() })
  }, [ass, layout, renderer, callbacks])
  return <div ref={wrapper} className={`pointer-events-none absolute inset-0 ${stale || drawn !== layout ? 'opacity-0' : ''}`} />
}
