import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FfmpegPull } from '@/features/onboarding/useModelPulls'
import type { ReactNode } from 'react'
import { Button } from '@thewrong/ui'
import { ApiError, type Api, type SceneLayout, type Song, type SquareView, type TimingUpdate, type WideView } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const mocks = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock('@/features/editor/subtitleRenderer', () => ({ createSubtitleRenderer: mocks.create, SubtitleFontCache: class {} }))
import { Monitor } from '@/features/editor/Monitor'
import { LiveVisualizer } from '@/features/editor/live/LiveVisualizer'
import { PictureCloseup, VideoEcho } from '@/features/editor/PictureCloseup'
import type { MonitorSettings } from '@/features/editor/monitorSettings'
import type { ShownScene } from '@/features/editor/live/LiveVisualizer'
import { SlotMediaView } from '@/features/editor/SlotMediaView'
import { PickButtons } from '@/features/editor/PickButtons'
import type { SceneArrival } from '@/features/editor/useSteadyPreview'
import { applyLook } from '@/features/theme/theme'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { SubtitleFontCache } from '@/features/editor/subtitleRenderer'
import { snapshot, songOf } from './fixtures'
import { CANVAS } from './fixtures/canvasColors'

const song = songOf({ id: '20261113-abcdef', title: '시험', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, background: null, source: { filename: 'source.mp4', original_name: 'source.mp4', sha256: 'x', size: 1, video: true }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null, preview_video: 'ready' }) as Song
const settings = { background: 'source' as const, resolution: '1280x720' as const, box: true, boxOpacity: 60, boxTone: 'dark' as const }
let parent: HookHarness | undefined
let child: HookHarness | undefined
let sequence = 0
const stage = { getBoundingClientRect: () => ({ width: 640, height: 360 }) }
const canvas = { dataset: {}, className: '', remove: vi.fn() }
const host = { appendChild: vi.fn() }
let videoListeners: Map<string, () => void>
let video: { currentTime: number; playbackRate: number; paused: boolean; seeking: boolean; addEventListener: (name: string, fn: () => void) => void; removeEventListener: (name: string) => void; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; getAttribute: ReturnType<typeof vi.fn>; setAttribute: ReturnType<typeof vi.fn>; removeAttribute: ReturnType<typeof vi.fn>; load: ReturnType<typeof vi.fn> }
let audio: { current: HTMLAudioElement }

function element(tree: ReactNode, predicate: (item: Element) => boolean): Element {
  const found = findElement(tree, predicate)
  if (!found) throw new Error('요소를 찾을 수 없습니다.')
  return found
}
function setRef(entry: Element, value: unknown): void { (entry.props.ref as { current: unknown }).current = value }

beforeEach(() => {
  vi.useFakeTimers(); sequence = 0; mocks.create.mockReset()
  videoListeners = new Map()
  video = { currentTime: 0, playbackRate: 1, paused: true, seeking: false, addEventListener: (name, fn) => { videoListeners.set(name, fn) }, removeEventListener: (name) => { videoListeners.delete(name) }, play: vi.fn(async () => { video.paused = false }), pause: vi.fn(() => { video.paused = true }), getAttribute: vi.fn(() => 'video'), setAttribute: vi.fn(), removeAttribute: vi.fn(), load: vi.fn() }
  audio = { current: { currentTime: 2, pause: vi.fn() } as unknown as HTMLAudioElement }
  vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, devicePixelRatio: 2, setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(() => fn(0), 16), cancelAnimationFrame: clearTimeout, addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) })
  vi.stubGlobal('document', { hidden: false, addEventListener: () => {}, removeEventListener: () => {}, createElement: () => canvas })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(() => { child?.unmount(); parent?.unmount(); child = undefined; parent = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

it('가사가 없어도 음표가 준비되면 비주얼라이저를 요청하고, 음표가 오래되면 멈춘다', async () => {
  const preview = vi.fn().mockResolvedValue({ ass: 'bars', overflow: 0 })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  const withNotes = (notes: Song['status']['notes']): Song => ({ ...song, has_lyrics: false, status: { ...song.status, notes } })
  let current = withNotes('stale')
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song: current, settings: { ...settings, squareView: 'radar', wideView: 'off' }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  await settle()
  expect(preview).not.toHaveBeenCalled()
  current = withNotes('ready'); parent.rerender(); await settle()
  expect(preview).toHaveBeenCalledTimes(1)
  expect(preview).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ square_view: 'radar', wide_view: 'off' }))
  current = withNotes('stale'); parent.rerender(); await settle()
  expect(preview).toHaveBeenCalledTimes(1)
})

it('비주얼라이저 칸을 켜면 어떤 조합이든 재생 키를 실어 가사 아래에서 직접 그리고, 가사 요청에는 키를 싣지 않는다', async () => {
  const preview = vi.fn().mockResolvedValue({ ass: 'bars', overflow: 0 })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let semitones = 0
  let views: { squareView: SquareView; wideView: WideView } = { squareView: 'radar', wideView: 'bars' }
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, ...views }, draft: [], semitones, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  const layer = () => findElement(parent!.tree, (item) => item.type === LiveVisualizer)
  await settle()
  expect(preview).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ square_view: 'radar', wide_view: 'bars' }))
  expect(preview.mock.calls.at(-1)?.[1]).not.toHaveProperty('semitones')
  expect(layer()?.props).toEqual(expect.objectContaining({ square: 'radar', wide: 'bars', boxTone: 'dark', background: undefined, semitones: 0, opacity: 60 }))
  const calls = preview.mock.calls.length
  semitones = -3; parent.rerender(); await settle()
  expect(preview).toHaveBeenCalledTimes(calls)
  expect(layer()?.props).toEqual(expect.objectContaining({ semitones: -3 }))
  views = { squareView: 'off', wideView: 'heat' }; parent.rerender(); await settle()
  expect(preview).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ square_view: 'off', wide_view: 'heat' }))
  expect(layer()?.props).toEqual(expect.objectContaining({ square: 'off', wide: 'heat', semitones: -3 }))
  expect(layer()?.props.words).toBeUndefined()
  preview.mockResolvedValue({ ass: 'ASS', overflow: 0, words: [[1, 2, '작은', 0]] })
  views = { squareView: 'starwords', wideView: 'off' }; parent.rerender(); await settle()
  expect(layer()?.props.words).toBe('[[1,2,"작은",0]]')
  const stageChildren = (element(parent.tree, (item) => item.props['data-testid'] === 'editor-monitor-stage').props.children as unknown[]).filter(Boolean) as Element[]
  const order = stageChildren.map((item) => typeof item.type === 'function' ? item.type.name : item.type)
  expect(order.indexOf('LiveVisualizer')).toBeGreaterThanOrEqual(0)
  expect(order.indexOf('LiveVisualizer')).toBeLessThan(order.indexOf('SubtitleCanvas'))
  expect(order.indexOf('SlotMediaView')).toBeGreaterThan(order.indexOf('LiveVisualizer'))
  expect(order.indexOf('SlotMediaView')).toBeLessThan(order.indexOf('SubtitleCanvas'))
  views = { squareView: 'off', wideView: 'off' }; parent.rerender(); await settle()
  expect(layer()).toBeUndefined()
})

it('트래커 칸의 파일은 그림 아래에, 다른 칸의 파일은 그림 위에 놓고, 음표가 없으면 모두 위에 놓는다', async () => {
  const preview = vi.fn().mockResolvedValue({ ass: '', overflow: 0 })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  const [tracked, covered] = ['1', '2'].map((name) => ({ filename: `slot-${name}.mp4`, original_name: name, kind: 'video' as const }))
  let shown: Song = { ...song, slot_media: { third: tracked, fourth: covered } }
  let colors: MonitorSettings['trackerColors'] = { third: 'auto' }
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song: shown, settings: { ...settings, layout: 'duo', squareView: 'radar', wideView: 'off', thirdView: 'tracker', fourthView: 'wave', trackerColors: colors }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    const player = findElement(tree, (item) => item.type === 'video')
    if (player) setRef(player, video)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  const layers = () => ((element(parent!.tree, (item) => item.props['data-testid'] === 'editor-monitor-stage').props.children as unknown[]).flat().filter(Boolean) as Element[])
    .flatMap((item): unknown[] => item.type === LiveVisualizer ? ['그림'] : item.type === SlotMediaView ? [Object.keys(item.props.files as object)] : [])
  const live = () => element(parent!.tree, (item) => item.type === LiveVisualizer).props
  await settle()
  expect(layers()).toEqual([['third'], '그림', ['fourth']])
  expect(live()).toMatchObject({ split: { third: 'tracker', fourth: 'off' }, trackers: { backed: ['third'], colors: { third: 'auto' } } })
  expect(preview).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ third_view: 'tracker', fourth_view: 'off', media_slots: ['third', 'fourth'] }))
  const first = live()
  const players = element(parent.tree, (item) => item.type === SlotMediaView).props.players as { current: Map<string, { currentTime: number }> }
  const time = (first.trackers as { time: (slot: string) => number }).time
  expect(time('third')).toBe(0)
  players.current.set('third', { currentTime: 3.5 })
  expect(time('third')).toBe(3.5)
  parent.rerender(); await settle()
  expect(live().trackers).toBe(first.trackers)
  colors = { third: 'pink' }; parent.rerender(); await settle()
  expect(live()).toMatchObject({ revision: first.revision, trackers: { colors } })
  shown = { ...shown, slot_media: { third: { ...tracked, filename: 'slot-3.mp4' }, fourth: covered } }; parent.rerender(); await settle()
  expect(live().revision).not.toBe(first.revision)
  shown = { ...shown, status: { ...song.status, notes: 'none' } }; parent.rerender(); await settle()
  expect(layers()).toEqual([['third', 'fourth']])
})

it.each([undefined, 'collage'] as const)('가로(%s)는 가로에 넣은 파일을 트래커 칸의 자리에만 그림 아래로 깔고, 세로에 넣은 파일은 보지 않는다', async (layout) => {
  const preview = vi.fn().mockResolvedValue({ ass: '', overflow: 0 })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  const [laid, stood] = ['1', '2'].map((name) => ({ filename: `slot-${name}.mp4`, original_name: name, kind: 'video' as const }))
  const shown: Song = { ...song, slot_media: { square: stood, third: stood }, landscape_media: { square: laid, second: laid } }
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song: shown, settings: { ...settings, background: 'source', layout, squareView: 'tracker', secondView: 'graph', wideView: 'off', trackerColors: { square: 'auto' } }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    const player = findElement(tree, (item) => item.type === 'video')
    if (player) setRef(player, video)
    return tree
  })
  await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  const media = () => { const found: Element[] = []; findElement(parent!.tree, (item) => { if (item.type === SlotMediaView) found.push(item); return false }); return found.map(({ props }) => ({ files: props.files, places: props.places })) }
  const live = element(parent.tree, (item) => item.type === LiveVisualizer).props
  expect(media()).toEqual([{ files: { square: laid }, places: undefined }, { files: {}, places: undefined }])
  expect(live.trackers).toMatchObject({ backed: ['square'], colors: { square: 'auto' } })
  expect(preview.mock.lastCall![1]).not.toHaveProperty('media_slots')
  const boxes = { square: [1, 2, 3, 4], wide: [0, 0, 1, 1] }
  ;(live.onShown as (scene: unknown) => void)({ data: { boxes }, views: {} }); await parent.flush()
  expect(media()[0].places).toBe(boxes)
})

it('테마를 바꾸면 그 테마의 자막을 다시 받아 그 테마의 글꼴로 새로 그린다', async () => {
  const root = { dataset: {}, classList: { toggle: () => false } } as unknown as HTMLElement
  const preview = vi.fn(async (_: string, { visualizer_style: style }: { visualizer_style: string }) => ({ ass: `가사 ${style}`, overflow: 0 }))
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  const subtitles = () => element(parent!.tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas')
  await settle()
  expect(subtitles().props).toMatchObject({ ass: '가사 smooth', style: 'smooth' })
  applyLook({ theme: 'rpg', mode: 'light' }, root); parent.rerender(); await parent.flush()
  expect(subtitles().props).toMatchObject({ ass: '가사 smooth', style: 'smooth' })
  await settle()
  expect(subtitles().props).toMatchObject({ ass: '가사 rpg', style: 'rpg' })
  applyLook({ theme: 'default', mode: 'light' }, root)
})

it('곡에서 정한 화면 테마와 도트로 자막과 비주얼라이저를 함께 그린다', async () => {
  const preview = vi.fn().mockResolvedValue({ ass: '가사', overflow: 0 })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, squareView: 'radar', screenTheme: 'terminal', screenDots: false }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  })
  await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(preview).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ visualizer_style: 'dots', screen_dots: false }))
  expect(element(parent.tree, (item) => item.type === LiveVisualizer).props).toMatchObject({ theme: 'terminal', dots: false })
})

it('음표가 없는 곡은 고른 비주얼라이저 대신 두 칸 모두 끄기로 요청한다', async () => {
  const preview = vi.fn().mockResolvedValue({ ass: 'lyrics', overflow: 0 })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song: { ...song, note_count: 0 }, settings: { ...settings, squareView: 'graph', wideView: 'rhythm' }, draft: [], semitones: 4, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  })
  await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(preview).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ square_view: 'off', wide_view: 'off' }))
  expect(findElement(parent.tree, (item) => item.type === LiveVisualizer)).toBeUndefined()
})

it('배경에 맞추기에서만 배경과 바꾼 이미지를 미리보기에 반영한다', async () => {
  const preview = vi.fn().mockResolvedValue({ ass: 'box', overflow: 0 })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let current: MonitorSettings = { ...settings, boxTone: 'light' }
  let backgroundRevision = 0
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: current, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache, backgroundRevision })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  const last = () => preview.mock.lastCall?.[1]
  await settle()
  expect(last()).toMatchObject({ box_tone: 'light' })
  expect(last()).not.toHaveProperty('background')
  current = { ...current, background: 'image' }; backgroundRevision = 1; parent.rerender(); await settle()
  expect(preview).toHaveBeenCalledTimes(1)
  current = { ...current, boxTone: 'auto' }; parent.rerender(); await settle()
  expect(last()).toMatchObject({ box_tone: 'auto', background: 'image' })
  expect(preview).toHaveBeenCalledTimes(2)
  backgroundRevision = 2; parent.rerender(); await settle()
  expect(preview).toHaveBeenCalledTimes(3)
  current = { ...current, background: 'solid' }; parent.rerender(); await settle()
  expect(last()).toMatchObject({ background: 'solid' })
})

it('추가 설정과 가수 변경을 미리보기에 반영하고 가사 없이도 카드를 요청한다', async () => {
  const preview = vi.fn().mockResolvedValue({ ass: 'card', overflow: 0 })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let current: Song = { ...song, has_lyrics: false, artist: '가수' }
  let extras = { ...settings, ruby: true, titleCard: { seconds: 5 }, countdown: { min_gap: 5 } }
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song: current, settings: extras, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  })
  await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(preview).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ ruby: true, title_card: { seconds: 5 }, countdown: { min_gap: 5 } }))
  extras = { ...extras, titleCard: { seconds: 7 }, countdown: { min_gap: 8 } }
  parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(preview).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ title_card: { seconds: 7 }, countdown: { min_gap: 8 } }))
  current = { ...current, artist: '새 가수' }; parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(preview).toHaveBeenCalledTimes(3)
  current = { ...current, has_lyrics: true }; parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(preview).toHaveBeenCalledTimes(4)
})

it('ASS를 받은 뒤 생성하고, draft 변경과 오류·재생 시계를 처리한다', async () => {
  const track = vi.fn().mockResolvedValue(undefined)
  const draw = vi.fn().mockResolvedValue(undefined)
  const destroy = vi.fn().mockResolvedValue(undefined)
  const renderer = { renderer: { setTrack: track }, manualRender: draw, resize: vi.fn().mockResolvedValue(undefined), destroy }
  mocks.create.mockResolvedValue(renderer)
  const preview = vi.fn().mockImplementation(async () => ({ ass: `ass-${++sequence}`, overflow: 0 }))
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  let draft: TimingUpdate[] = []
  let playing = false
  let position = 2
  const fontCache = new SubtitleFontCache()
  let props: Parameters<typeof Monitor>[0]
  const render = () => {
    props = { api, song, settings, draft, semitones: 0, audio, playing, position, reloadKey: null, proxyFailed: false, fontCache }
    const tree = Monitor(props)
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  }
  parent = new HookHarness(render)
  await parent.flush()
  expect(mocks.create).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(150); await parent.flush()
  const canvasComponent = () => element(parent!.tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas')
  const renderCanvas = () => {
    const entry = canvasComponent()
    const component = entry.type as (props: unknown) => ReactNode
    const tree = component(entry.props)
    setRef(element(tree, (item) => item.type === 'div'), host)
    return tree
  }
  child = new HookHarness(renderCanvas)
  await child.flush(); await child.flush()
  expect(mocks.create).toHaveBeenCalledOnce()
  draft = [{ index: 2, span: [12, 13] }]
  parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(preview.mock.calls.at(-1)?.[1].draft).toEqual(draft)
  child.rerender(); await child.flush()
  expect(track).toHaveBeenCalledWith('ass-2')
  expect(mocks.create).toHaveBeenCalledOnce()
  preview.mockRejectedValueOnce(new ApiError(400, '실패', [{ index: 2, level: 'error', code: 'unplaceable', message: '배치 불가' }]))
  draft = [{ index: 2, span: [1, 2] }]
  parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(element(parent.tree, (item) => typeof item.props.children === 'string' && item.props.children.includes('3번째 블록')).props.children).toContain('3번째 블록')
  expect(track).toHaveBeenCalledTimes(1)
  audio.current.currentTime = 4; position = 4
  parent.rerender(); await parent.flush()
  expect(video.currentTime).toBe(4)
  video.seeking = true
  audio.current.currentTime = 6; position = 6
  parent.rerender(); await parent.flush()
  expect(video.currentTime).toBe(4)
  video.seeking = false
  videoListeners.get('seeked')?.()
  expect(video.currentTime).toBe(6)
  audio.current.currentTime = 2; position = 2
  playing = true; video.currentTime = 1
  parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(32)
  expect(video.currentTime).toBe(2)
  expect(draw).toHaveBeenCalledWith(expect.objectContaining({ mediaTime: 2 }))
  const firstClock = audio.current
  audio.current = { currentTime: 7 } as HTMLAudioElement
  await vi.advanceTimersByTimeAsync(16)
  expect(draw).toHaveBeenLastCalledWith(expect.objectContaining({ mediaTime: 7 }))
  expect(video.currentTime).toBe(7)
  audio.current = firstClock
  video.currentTime = 2.05
  await vi.advanceTimersByTimeAsync(16)
  expect(video.currentTime).toBe(2.05)
  video.currentTime = 1.8
  await vi.advanceTimersByTimeAsync(16)
  expect(video.currentTime).toBe(1.8)
  expect(video.playbackRate).toBeGreaterThan(1)
  audio.current.currentTime = 2.3
  await vi.advanceTimersByTimeAsync(16)
  expect(video.currentTime).toBe(2.3)
  audio.current.currentTime = 2; video.currentTime = 2
  await vi.advanceTimersByTimeAsync(16)
  video.seeking = true; video.currentTime = 1
  await vi.advanceTimersByTimeAsync(16)
  expect(video.currentTime).toBe(1)
  const drawsBefore = draw.mock.calls.length
  audio.current.currentTime = 2.5; position = 2.5
  parent.rerender(); await parent.flush()
  expect(draw.mock.calls.length).toBe(drawsBefore)
  child.unmount(); child = undefined
  expect(destroy).toHaveBeenCalledOnce()
  parent.unmount(); parent = undefined
  expect(video.removeAttribute).toHaveBeenCalledWith('src')
  expect(video.load).toHaveBeenCalledOnce()
})

it('재생 중 문서가 숨으면 영상을 멈추고 한 번 그리며 루프를 멈추고, 다시 보이면 시계에 맞춰 재생과 그리기를 잇는다', async () => {
  const listeners = new Map<string, Set<() => void>>()
  let hidden = false
  vi.stubGlobal('document', {
    get hidden() { return hidden },
    addEventListener: (type: string, listener: () => void) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(listener) },
    removeEventListener: (type: string, listener: () => void) => { listeners.get(type)?.delete(listener) },
    createElement: () => canvas
  })
  const visibilityChange = () => { for (const listener of [...listeners.get('visibilitychange') ?? []]) listener() }
  const draw = vi.fn().mockResolvedValue(undefined)
  const api = { previewSubtitles: vi.fn().mockResolvedValue({ ass: 'a', overflow: 0 }), previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let playing = false
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings, draft: [], semitones: 0, audio, playing, position: 2, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    const subtitles = findElement(tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas')
    if (subtitles) (subtitles.props.renderer as { current: unknown }).current = { manualRender: draw }
    return tree
  })
  await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  playing = true; parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(32)
  expect(video.play).toHaveBeenCalled()
  expect(draw).toHaveBeenCalled()
  video.pause.mockClear(); draw.mockClear()
  hidden = true; visibilityChange()
  expect(video.pause).toHaveBeenCalled()
  expect(draw).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(100)
  expect(draw).toHaveBeenCalledOnce()
  video.play.mockClear(); draw.mockClear(); video.currentTime = 0; audio.current.currentTime = 3
  hidden = false; visibilityChange()
  expect(video.currentTime).toBe(3)
  expect(video.play).toHaveBeenCalledOnce()
  expect(draw).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(16)
  expect(draw).toHaveBeenCalledWith(expect.objectContaining({ mediaTime: 3 }))
})

it('영상이 없는 배경에서 문서가 숨은 채 재생이 시작돼도, 다시 보이면 재생을 따라 계속 그린다', async () => {
  const listeners = new Set<() => void>()
  let hidden = true
  vi.stubGlobal('document', {
    get hidden() { return hidden },
    addEventListener: (type: string, listener: () => void) => { if (type === 'visibilitychange') listeners.add(listener) },
    removeEventListener: (_: string, listener: () => void) => { listeners.delete(listener) },
    createElement: () => canvas
  })
  const draw = vi.fn().mockResolvedValue(undefined)
  const api = { previewSubtitles: vi.fn().mockResolvedValue({ ass: 'a', overflow: 0 }) } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let playing = false
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, background: 'solid' }, draft: [], semitones: 0, audio, playing, position: 2, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    const subtitles = findElement(tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas')
    if (subtitles) (subtitles.props.renderer as { current: unknown }).current = { manualRender: draw }
    return tree
  })
  await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  draw.mockClear()
  playing = true; parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(100)
  expect(draw).toHaveBeenCalledOnce()
  draw.mockClear(); audio.current.currentTime = 3
  hidden = false; for (const listener of [...listeners]) listener()
  await vi.advanceTimersByTimeAsync(16)
  expect(draw).toHaveBeenLastCalledWith(expect.objectContaining({ mediaTime: 3 }))
  audio.current.currentTime = 4
  await vi.advanceTimersByTimeAsync(16)
  expect(draw).toHaveBeenLastCalledWith(expect.objectContaining({ mediaTime: 4 }))
  playing = false; parent.rerender(); await parent.flush(); draw.mockClear()
  await vi.advanceTimersByTimeAsync(100)
  expect(draw).not.toHaveBeenCalled()
})

it('사본이 없는 영상 곡을 열면 사본 작업을 자동 요청한다', async () => {
  const start = vi.fn().mockResolvedValue(true)
  const api = { audioUrl: () => '', getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 1, values: [[0, 0]] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [] }), getNotes: vi.fn().mockResolvedValue({ notes: [], auto: [], edited: false }) } as unknown as Api
  parent = new HookHarness(() => EditorScreen({ api, song: { ...song, preview_video: 'none' }, visible: true, busy: false, initialIndex: null, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true, onStartProxy: start }))
  await parent.flush()
  expect(start).toHaveBeenCalledOnce()
})

it('ffmpeg를 받는 동안 열어 둔 영상 곡은 설치가 끝나면 사본 작업을 요청한다', async () => {
  const start = vi.fn().mockResolvedValue(true)
  const api = { audioUrl: () => '', getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 1, values: [[0, 0]] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [] }), getNotes: vi.fn().mockResolvedValue({ notes: [], auto: [], edited: false }) } as unknown as Api
  let ffmpeg: FfmpegPull = { waiting: true, installed: null }
  parent = new HookHarness(() => EditorScreen({ api, song: { ...song, preview_video: 'none' }, visible: true, busy: false, initialIndex: null, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true, ffmpeg, onStartProxy: start }))
  await parent.flush()
  const status = async () => {
    const shown = element(parent!.tree, (item) => item.type === Monitor).props as unknown as Parameters<typeof Monitor>[0]
    const view = new HookHarness(() => Monitor({ ...shown, settings }))
    await view.flush()
    try { return JSON.stringify(element(view.tree, (item) => item.type === 'span' && JSON.stringify(item.props.children).includes('중입니다.')).props.children) }
    finally { view.unmount() }
  }
  expect(await status()).toContain('영상 처리 도구를 받는 중입니다.')
  expect(start).not.toHaveBeenCalled()
  ffmpeg = { waiting: false, installed: { id: 'pull', at: '2027-01-02T10:00:00Z' } }
  parent.rerender(); await parent.flush()
  expect(start).toHaveBeenCalledOnce()
  expect(await status()).toContain('미리보기 영상을 만드는 중입니다.')
})

it('연속 드래그 중 완료된 요청을 반영하고 늦은 옛 응답은 무시한다', async () => {
  const requests: { resolve: (value: { ass: string; overflow: number }) => void }[] = []
  const preview = vi.fn(() => new Promise<{ ass: string; overflow: number }>((resolve) => requests.push({ resolve })))
  const track = vi.fn().mockResolvedValue(undefined)
  mocks.create.mockResolvedValue({ renderer: { setTrack: track }, manualRender: vi.fn().mockResolvedValue(undefined), resize: vi.fn().mockResolvedValue(undefined), destroy: vi.fn().mockResolvedValue(undefined) })
  const api = { previewSubtitles: preview, previewVideoUrl: () => '' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let draft: TimingUpdate[] = []
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings, draft, semitones: 0, audio, playing: false, position: 2, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  })
  await parent.flush(); await vi.advanceTimersByTimeAsync(150)
  requests[0].resolve({ ass: 'initial', overflow: 0 }); await parent.flush()
  const canvasComponent = () => element(parent!.tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas')
  child = new HookHarness(() => {
    const entry = canvasComponent(); const tree = (entry.type as (props: unknown) => ReactNode)(entry.props)
    setRef(element(tree, (item) => item.type === 'div'), host)
    return tree
  })
  await child.flush(); await child.flush()
  for (let i = 0; i < 3; i += 1) {
    draft = [{ index: 0, span: [i + 1, i + 2] }]
    parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(50)
  }
  expect(requests).toHaveLength(2)
  draft = [{ index: 0, span: [4, 5] }]; parent.rerender(); await parent.flush()
  requests[1].resolve({ ass: 'middle', overflow: 0 }); await parent.flush(); child.rerender(); await child.flush()
  expect(track).toHaveBeenCalledWith('middle')
  await vi.advanceTimersByTimeAsync(150)
  draft = [{ index: 0, span: [5, 6] }]; parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(150)
  expect(requests).toHaveLength(4)
  requests[3].resolve({ ass: 'latest', overflow: 0 }); await parent.flush(); child.rerender(); await child.flush()
  requests[2].resolve({ ass: 'old', overflow: 0 }); await parent.flush(); child.rerender(); await child.flush()
  expect(track).toHaveBeenCalledWith('latest')
  expect(track).not.toHaveBeenCalledWith('old')
})

it('첫 배치 오류는 이전 미리보기를 언급하지 않고 정렬 해제 뒤 옛 ASS를 버린다', async () => {
  const preview = vi.fn().mockRejectedValueOnce(new ApiError(400, '실패', [{ index: 2, level: 'error', code: 'unplaceable', message: '배치 불가' }])).mockResolvedValue({ ass: 'saved', overflow: 0 })
  const api = { previewSubtitles: preview, previewVideoUrl: () => '' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let current = song
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song: current, settings, draft: [], semitones: 0, audio, playing: false, position: 2, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  })
  await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  const message = element(parent.tree, (item) => typeof item.props.children === 'string' && item.props.children.includes('3번째 블록')).props.children as string
  expect(message).not.toContain('마지막 미리보기')
  current = { ...song, status: { ...song.status, alignment: 'stale' } }
  parent.rerender(); await parent.flush()
  current = song; parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(findElement(parent.tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas')).toBeDefined()
  current = { ...song, status: { ...song.status, alignment: 'stale' } }; parent.rerender(); await parent.flush()
  current = song; parent.rerender(); await parent.flush()
  expect(findElement(parent.tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas')).toBeUndefined()
})

it('렌더 오류 뒤 성공한 요청은 새 캔버스 시도를 만들고 준비 후 오류를 지운다', async () => {
  const api = { previewSubtitles: vi.fn().mockResolvedValue({ ass: 'same', overflow: 0 }), previewVideoUrl: () => '' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let draft: TimingUpdate[] = []
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings, draft, semitones: 0, audio, playing: false, position: 2, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  })
  await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  const subtitle = () => element(parent!.tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas')
  const oldKey = subtitle().key
  ;(subtitle().props.onError as () => void)(); await parent.flush()
  expect(findElement(parent.tree, (item) => item.props.children === '자막 미리보기를 표시하지 못했습니다.')).toBeDefined()
  draft = [{ index: 0, span: [1, 2] }]; parent.rerender(); await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(subtitle().key).not.toBe(oldKey)
  ;(subtitle().props.onReady as () => void)(); await parent.flush()
  expect(findElement(parent.tree, (item) => item.props.children === '자막 미리보기를 표시하지 못했습니다.')).toBeUndefined()
})

it('모니터는 접근 가능한 영역이며 사본 재시도 버튼의 대상을 명시한다', async () => {
  const api = { previewSubtitles: vi.fn().mockResolvedValue({ ass: 'x', overflow: 0 }) } as unknown as Api
  const fontCache = new SubtitleFontCache()
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song: { ...song, preview_video: 'none', has_lyrics: false }, settings, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: true, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  await parent.flush()
  expect(element(parent.tree, (item) => item.props['data-testid'] === 'editor-monitor-stage').props).toMatchObject({ role: 'region', 'aria-label': '영상 미리보기' })
  expect(element(parent.tree, (item) => item.type === Button).props).toMatchObject({ appearance: 'link', children: '미리보기 영상 다시 만들기' })
})

it('취소된 사본이 남은 곡을 다시 열면 사본 생성을 한 번 요청한다', async () => {
  const start = vi.fn().mockResolvedValue(true)
  const api = { audioUrl: () => '', getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 1, values: [[0, 0]] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [] }), getNotes: vi.fn().mockResolvedValue({ notes: [], auto: [], edited: false }) } as unknown as Api
  const lastProxy = { id: 'old', kind: 'proxy', status: 'cancelled' } as Song['last_proxy_job']
  parent = new HookHarness(() => EditorScreen({ api, song: { ...song, preview_video: 'stale', last_proxy_job: lastProxy }, visible: true, busy: false, initialIndex: null, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true, onStartProxy: start }))
  await parent.flush()
  expect(start).toHaveBeenCalledOnce()
})

it('이미 진행 중인 사본을 취소하면 같은 편집기에서 자동으로 재시작하지 않는다', async () => {
  const start = vi.fn().mockResolvedValue(true)
  const api = { audioUrl: () => '', getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 1, values: [[0, 0]] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [] }), getNotes: vi.fn().mockResolvedValue({ notes: [], auto: [], edited: false }) } as unknown as Api
  let current: Song = { ...song, preview_video: 'none', job: { job_id: 'p', kind: 'proxy', status: 'running' } }
  parent = new HookHarness(() => EditorScreen({ api, song: current, visible: true, busy: false, initialIndex: null, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true, onStartProxy: start }))
  await parent.flush()
  current = { ...current, job: null, last_proxy_job: { id: 'p', kind: 'proxy', status: 'cancelled' } as Song['last_proxy_job'] }
  parent.rerender(); await parent.flush()
  expect(start).not.toHaveBeenCalled()
})

it('첫 영상 만들기 모달 뒤에서는 사본을 시작하지 않고 준비된 사본이 옛 취소보다 우선한다', async () => {
  const start = vi.fn().mockResolvedValue(true)
  const api = { audioUrl: () => '', getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 1, values: [[0, 0]] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [] }), getNotes: vi.fn().mockResolvedValue({ notes: [], auto: [], edited: false }) } as unknown as Api
  let current: Song = { ...song, has_lyrics: false, preview_video: 'none', status: { separation: 'none', notes: 'none', alignment: 'none' } }
  let makeOpen = true; let busy = false
  parent = new HookHarness(() => EditorScreen({ api, song: current, visible: true, busy, makeOpen, initialIndex: null, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true, onStartProxy: start }))
  await parent.flush(); expect(start).not.toHaveBeenCalled()
  current = { ...current, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, job: { job_id: 'make-1', kind: 'make', status: 'running' } }; busy = true
  parent.rerender(); await parent.flush(); expect(start).not.toHaveBeenCalled()
  current = { ...current, job: null, preview_video: 'ready', last_job: snapshot({ id: 'make-1', status: 'done' }), last_proxy_job: snapshot({ id: 'old', kind: 'proxy', status: 'cancelled' }) }; busy = false; makeOpen = false
  parent.rerender(); await parent.flush(); expect(start).not.toHaveBeenCalled()
  expect(element(parent.tree, (item) => item.type === Monitor).props.proxyFailed).toBe(false)
})

it.each(['make', 'export'] as const)('%s 작업 뒤 사본이 없으면 이전 시도와 무관하게 한 번 시작한다', async (kind) => {
  const start = vi.fn().mockResolvedValue(true)
  const api = { audioUrl: () => '', getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 1, values: [[0, 0]] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [] }), getNotes: vi.fn().mockResolvedValue({ notes: [], auto: [], edited: false }) } as unknown as Api
  let current: Song = { ...song, preview_video: 'none' }; let makeOpen = false; let busy = false
  parent = new HookHarness(() => EditorScreen({ api, song: current, visible: true, busy, makeOpen, initialIndex: null, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true, onStartProxy: start }))
  await parent.flush(); expect(start).toHaveBeenCalledTimes(1)
  current = { ...current, job: { job_id: 'work', kind, status: 'running' }, last_proxy_job: snapshot({ id: 'old', kind: 'proxy', status: 'failed' }) }; busy = true; makeOpen = kind === 'make'
  parent.rerender(); await parent.flush(); expect(start).toHaveBeenCalledTimes(1)
  current = { ...current, job: null, last_job: snapshot({ id: 'work', kind, status: 'done' }) }; busy = false
  parent.rerender(); await parent.flush()
  if (kind === 'make') { expect(start).toHaveBeenCalledTimes(1); makeOpen = false; parent.rerender(); await parent.flush() }
  expect(start).toHaveBeenCalledTimes(2)
  parent.rerender(); await parent.flush(); expect(start).toHaveBeenCalledTimes(2)
})

it('이전 사본 시작 응답이 늦게 도착해도 새 작업의 실패 표시를 지우지 않는다', async () => {
  let finishOld!: (started: boolean) => void
  const start = vi.fn().mockImplementationOnce(() => new Promise<boolean>((resolve) => { finishOld = resolve })).mockResolvedValueOnce(false)
  const api = { audioUrl: () => '', getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 1, values: [[0, 0]] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [] }), getNotes: vi.fn().mockResolvedValue({ notes: [], auto: [], edited: false }) } as unknown as Api
  let current: Song = { ...song, preview_video: 'none' }; let busy = false
  parent = new HookHarness(() => EditorScreen({ api, song: current, visible: true, busy, initialIndex: null, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true, onStartProxy: start }))
  await parent.flush()
  current = { ...current, job: { job_id: 'export', kind: 'export', status: 'running' } }; busy = true; parent.rerender(); await parent.flush()
  current = { ...current, job: null, last_job: snapshot({ id: 'export', kind: 'export', status: 'done' }) }; busy = false; parent.rerender(); await parent.flush()
  expect(element(parent.tree, (item) => item.type === Monitor).props.proxyFailed).toBe(true)
  finishOld(true); await parent.flush()
  expect(element(parent.tree, (item) => item.type === Monitor).props.proxyFailed).toBe(true)
})

it.each([true, false])('목록에서 돌아온 뒤 실패한 사본의 작업 선후 관계에 따라 재시도한다 (작업이 나중=%s)', async (workIsNewer) => {
  const start = vi.fn().mockResolvedValue(true)
  const api = { audioUrl: () => '', getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 1, values: [[0, 0]] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [] }), getNotes: vi.fn().mockResolvedValue({ notes: [], auto: [], edited: false }) } as unknown as Api
  const early = '2026-11-22T01:00:00.000001+00:00'; const late = '2026-11-22T01:00:00.000002+00:00'
  const current: Song = { ...song, preview_video: 'none', last_job: snapshot({ id: 'export', kind: 'export', status: 'done', created_at: workIsNewer ? late : early }), last_proxy_job: snapshot({ id: 'proxy', kind: 'proxy', status: 'failed', created_at: workIsNewer ? early : late }) }
  parent = new HookHarness(() => EditorScreen({ api, song: current, visible: true, busy: false, initialIndex: null, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true, onStartProxy: start }))
  await parent.flush(); expect(start).toHaveBeenCalledTimes(workIsNewer ? 1 : 0)
})

it('레이더만 고르든 두 칸을 고르든 영상 레이어를 만들지 않고 앱이 재생 시각에 맞춰 직접 그린다', async () => {
  const preview = vi.fn().mockResolvedValue({ ass: 'bars', overflow: 0 })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let views: { squareView: SquareView; wideView: WideView } = { squareView: 'radar', wideView: 'off' }
  let playing = false
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, ...views }, draft: [], semitones: 2, audio, playing, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  await settle()
  const live = () => findElement(parent!.tree, (item) => item.type === LiveVisualizer)
  expect(live()?.props).toEqual(expect.objectContaining({ square: 'radar', wide: 'off', semitones: 2, opacity: 60, boxTone: 'dark' }))
  const drawRef = live()?.props.drawRef as { current: (() => void) | null }
  const draw = vi.fn(); drawRef.current = draw
  playing = true; parent.rerender(); await settle()
  const drawn = draw.mock.calls.length
  expect(drawn).toBeGreaterThan(3)
  await vi.advanceTimersByTimeAsync(160)
  expect(draw.mock.calls.length).toBeGreaterThan(drawn)
  playing = false; parent.rerender(); await settle()
  views = { squareView: 'radar', wideView: 'bars' }; parent.rerender(); await settle()
  expect(live()?.props).toEqual(expect.objectContaining({ square: 'radar', wide: 'bars' }))
})

it('직접 그리는 비주얼라이저가 실패해도 자막을 먼저 그리고 재생 루프를 이어 가며, 실패를 알리고 회복하면 지운다', async () => {
  const subtitlesDrawn = vi.fn().mockResolvedValue(undefined)
  const api = { previewSubtitles: vi.fn().mockResolvedValue({ ass: 'a', overflow: 0 }), previewVideoUrl: () => 'video' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let playing = false
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, squareView: 'radar', wideView: 'off' }, draft: [], semitones: 0, audio, playing, position: 2, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    setRef(element(tree, (item) => item.type === 'video'), video)
    const subtitles = findElement(tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas')
    if (subtitles) (subtitles.props.renderer as { current: unknown }).current = { manualRender: subtitlesDrawn }
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  await settle()
  const drawRef = element(parent.tree, (item) => item.type === LiveVisualizer).props.drawRef as { current: (() => void) | null }
  let broken = true
  const order: string[] = []
  subtitlesDrawn.mockImplementation(async () => { order.push('subtitles') })
  drawRef.current = vi.fn(() => { order.push('live'); if (broken) throw new Error('getContext 실패') })
  const status = () => findElement(parent!.tree, (item) => item.props.role === 'status')?.props.children
  playing = true; parent.rerender(); await settle()
  expect(order.slice(0, 2)).toEqual(['subtitles', 'live'])
  const before = subtitlesDrawn.mock.calls.length
  await vi.advanceTimersByTimeAsync(160)
  expect(subtitlesDrawn.mock.calls.length).toBeGreaterThan(before)
  await parent.flush()
  expect(status()).toBe('비주얼라이저 미리보기를 그리지 못했습니다.')
  broken = false
  await vi.advanceTimersByTimeAsync(32); await parent.flush()
  expect(status()).toBeUndefined()
  playing = false; parent.rerender(); await settle()
  const redraw = element(parent.tree, (item) => item.type === LiveVisualizer).props.redraw as () => void
  broken = true; redraw(); await parent.flush()
  expect(status()).toBe('비주얼라이저 미리보기를 그리지 못했습니다.')
  broken = false; redraw(); await parent.flush()
  expect(status()).toBeUndefined()
})

it('직접 그리는 비주얼라이저는 다른 배율 화면으로 옮겨 픽셀 비율만 바뀌어도 캔버스 해상도를 다시 맞춘다', async () => {
  const queries: { query: string; listeners: Set<() => void> }[] = []
  let ratio = 1
  vi.stubGlobal('window', { devicePixelRatio: 1, matchMedia: (query: string) => {
    const entry = { query, listeners: new Set<() => void>() }; queries.push(entry)
    return { matches: true, addEventListener: (_: string, fn: () => void) => entry.listeners.add(fn), removeEventListener: (_: string, fn: () => void) => entry.listeners.delete(fn) }
  } })
  Object.defineProperty(window, 'devicePixelRatio', { get: () => ratio })
  const surface = { width: 1, height: 1, getBoundingClientRect: () => ({ width: 640, height: 360 }), getContext: () => null }
  const api = { getVisualizerScene: vi.fn(() => new Promise(() => {})), getFont: vi.fn(() => new Promise(() => {})) } as unknown as Api
  parent = new HookHarness(() => {
    const tree = LiveVisualizer({ api, songId: song.id, square: 'radar', wide: 'off', semitones: 0, opacity: 60, revision: 'r', audio: { current: null }, drawRef: { current: null }, redraw: () => {} })
    setRef(element(tree, (item) => item.type === 'canvas'), surface)
    return tree
  })
  await parent.flush()
  expect([surface.width, surface.height]).toEqual([640, 360])
  expect(queries.at(-1)?.query).toBe('(resolution: 1dppx)')
  ratio = 2
  for (const listener of [...queries.at(-1)!.listeners]) listener()
  expect([surface.width, surface.height]).toEqual([1280, 720])
  expect(queries.at(-1)?.query).toBe('(resolution: 2dppx)')
  expect(queries.slice(0, -1).every((entry) => entry.listeners.size === 0)).toBe(true)
  parent.unmount(); parent = undefined
  expect(queries.every((entry) => entry.listeners.size === 0)).toBe(true)
})

it.each([[['lyrics', 'square'], ['lyrics', 'square']], [[], undefined]] as const)('끈 외곽선 %j을 자막 미리보기와 비주얼라이저에 함께 넘긴다', async (outlinesOff, sent) => {
  const previewSubtitles = vi.fn<(id: string, body: { outlines_off?: readonly string[] }) => Promise<unknown>>(() => new Promise(() => {}))
  const api = { getVisualizerScene: vi.fn(() => new Promise(() => {})), getFont: vi.fn(() => new Promise(() => {})), previewSubtitles, previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, layout: 'tall', background: 'image', squareView: 'radar', outlinesOff }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(previewSubtitles.mock.lastCall?.[1].outlines_off).toEqual(sent)
  expect(element(parent.tree, (item) => item.type === LiveVisualizer).props.outlinesOff).toEqual(outlinesOff)
})

it('편집기 미리보기는 칸마다 고른 소리로 장면을 요청한다', async () => {
  const getVisualizerScene = vi.fn(() => new Promise(() => {}))
  const api = { getVisualizerScene, getFont: vi.fn(() => new Promise(() => {})), previewSubtitles: vi.fn(() => new Promise(() => {})), previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  const changes: Partial<MonitorSettings> = { layout: 'tall', background: 'image', squareView: 'spectrum', wideView: 'bars', secondView: 'wave', sources: { square: 'vocals', second: 'mr' } }
  const monitor = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, ...changes }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  await monitor.flush()
  const { props } = element(monitor.tree, (item) => item.type === LiveVisualizer)
  parent = new HookHarness(() => LiveVisualizer(props as unknown as Parameters<typeof LiveVisualizer>[0]))
  await parent.flush()
  monitor.unmount()
  expect(getVisualizerScene).toHaveBeenCalledWith(song.id, expect.objectContaining({ square_source: 'vocals', second_source: 'mr' }), expect.anything())
})

it('계기 가득의 작은 세 칸을 미리보기에 넘기고 장면을 요청할 때도 담는다', async () => {
  const getVisualizerScene = vi.fn(() => new Promise(() => {}))
  const api = { getVisualizerScene, getFont: vi.fn(() => new Promise(() => {})), previewSubtitles: vi.fn(() => new Promise(() => {})), previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  const changes: Partial<MonitorSettings> = { layout: 'gauge', background: 'image', squareView: 'radar', wideView: 'bars', secondView: 'ridge', thirdView: 'ring', fourthView: 'spectrum', fifthView: 'wave', sources: { fifth: 'mr' } }
  const monitor = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, ...changes }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  await monitor.flush()
  const { props } = element(monitor.tree, (item) => item.type === LiveVisualizer)
  expect(props.split).toMatchObject({ second: 'ridge', third: 'ring', fourth: 'spectrum', fifth: 'wave' })
  parent = new HookHarness(() => LiveVisualizer(props as unknown as Parameters<typeof LiveVisualizer>[0]))
  await parent.flush()
  monitor.unmount()
  expect(getVisualizerScene).toHaveBeenCalledWith(song.id, expect.objectContaining({ layout: 'gauge', third_view: 'ring', fourth_view: 'spectrum', fifth_view: 'wave', fifth_source: 'mr' }), expect.anything())
})

const tallLayout: SceneLayout = { name: 'tall', picture: [28, 28, 268, 636], canvas: CANVAS, panels_stay: true }
it('세로 그림은 서버가 준 자리와 색으로 배경을 놓고, 응답 전에는 그림을 숨기며, 단색이면 전체 배경으로 요청한다', async () => {
  const preview = vi.fn().mockResolvedValue({ ass: null, overflow: 0, layout: tallLayout })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let changes: Partial<MonitorSettings> = { layout: 'tall', background: 'image', lyricScale: 120, squareView: 'radar', wideView: 'bars', secondView: 'graph' }
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, ...changes }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  const styleOf = (predicate: (item: Element) => boolean) => element(parent!.tree, predicate).props.style
  const stageStyle = () => styleOf((item) => item.props['data-testid'] === 'editor-monitor-stage')
  const live = () => element(parent!.tree, (item) => item.type === LiveVisualizer).props
  await parent.flush()
  expect(styleOf((item) => item.type === 'img')).toEqual({ visibility: 'hidden' })
  expect(live().shownLayout).toBeUndefined()
  await settle()
  expect(preview).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ layout: 'tall', lyric_scale: 120, second_view: 'graph', background: 'image' }))
  expect(styleOf((item) => item.type === 'img')).toEqual({ left: '2.1875%', top: `${28 / 720 * 100}%`, width: '18.75%', height: `${608 / 720 * 100}%` })
  expect(stageStyle()).toEqual({ backgroundColor: '#E9ECF2' })
  expect(live()).toMatchObject({ split: { second: 'graph' }, layout: 'tall', shownLayout: 'tall' })
  const arrive = async (arrival: SceneArrival) => { (live().onArrival as (arrival: SceneArrival) => void)(arrival); await parent!.flush() }
  await arrive({ layout: 'tall' })
  preview.mockResolvedValue({ ass: null, overflow: 0 })
  changes = { ...changes, background: 'solid', lyricScale: 100 }; parent.rerender(); await settle()
  expect(live()).toMatchObject({ layout: undefined, shownLayout: 'tall' })
  expect(stageStyle()).toEqual({ backgroundColor: '#E9ECF2' })
  await arrive({})
  const request = preview.mock.lastCall![1] as Record<string, unknown>
  expect([request.layout, request.second_view, request.lyric_scale]).toEqual([undefined, undefined, undefined])
  expect(stageStyle()).toEqual({ backgroundColor: '#101418' })
  expect(live()).toMatchObject({ split: {}, layout: undefined, shownLayout: undefined })
})

it('가로와 세로를 바꾸면 자막 그리기를 새로 준비하지 않고 가사만 바꾸며, 바뀔 때까지 앞 화면의 가사를 숨긴다', async () => {
  const panel: SceneLayout = { ...tallLayout, name: 'panel', picture: [312, 94, 692, 404] }
  let answer: (() => void) | undefined
  let painted: (() => void) | undefined
  const manualRender = vi.fn(async () => {})
  const track = vi.fn(() => new Promise<void>((resolve) => { answer = resolve }))
  mocks.create.mockResolvedValue({ renderer: { setTrack: track }, resize: vi.fn().mockResolvedValue(undefined), manualRender, destroy: vi.fn().mockResolvedValue(undefined) })
  const api = { previewSubtitles: vi.fn(async (_id: string, { layout }: { layout?: string }) => layout === 'panel' ? { ass: '세로 가사', layout: panel } : { ass: '가로 가사', layout: tallLayout }), previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let layout: MonitorSettings['layout'] = 'tall'
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, layout, background: 'image' }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  await settle()
  const canvas = () => element(parent!.tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas')
  const { key } = canvas()
  child = new HookHarness(() => {
    const entry = canvas()
    const tree = (entry.type as (props: unknown) => ReactNode)(entry.props)
    setRef(element(tree, (item) => item.type === 'div'), host)
    return tree
  })
  const hidden = async () => { child!.rerender(); await child!.flush(); return String(element(child!.tree, (item) => item.type === 'div').props.className).includes('opacity-0') }
  await child.flush()
  expect(await hidden()).toBe(false)
  layout = 'panel'; parent.rerender(); await parent.flush()
  expect(await hidden()).toBe(true)
  expect(element(parent.tree, (item) => item.props['data-testid'] === 'editor-monitor-stage').props.style).toEqual({ backgroundColor: '#E9ECF2' })
  await settle()
  expect(canvas()).toMatchObject({ key, props: { ass: '세로 가사' } })
  expect(await hidden()).toBe(true)
  expect(track).toHaveBeenCalledExactlyOnceWith('세로 가사')
  manualRender.mockImplementation(() => new Promise<void>((resolve) => { painted = resolve }))
  answer!(); await child.flush()
  await vi.advanceTimersByTimeAsync(100); await child.flush()
  expect(await hidden()).toBe(true)
  painted!(); await child.flush()
  await vi.advanceTimersByTimeAsync(32); await child.flush()
  expect(await hidden()).toBe(false)
})

it('내보내기 미리보기만 세로 화면을 9:16 틀에 맞춰 자르고, 가사를 빼면 가사 없는 자막을 받는다', async () => {
  const panel: SceneLayout = { ...tallLayout, name: 'panel', picture: [312, 94, 692, 404] }
  const cut = { size: [720, 1280], kept: [0, 66, 720, 1500], placed: [38, 0, 682, 1280] }
  const preview = vi.fn(async (_id: string, { layout }: { layout?: string }) => layout === 'panel' ? { ass: '세로', layout: panel, frame: cut } : { ass: '가로', layout: tallLayout })
  const api = { previewSubtitles: preview, previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let shown: { still: boolean; settings: Partial<MonitorSettings> } = { still: true, settings: { layout: 'panel' } }
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, background: 'image', ...shown.settings }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache, fill: true, still: shown.still })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  const place = () => element(parent!.tree, (item) => item.props['data-testid'] === 'editor-monitor-stage').props.style as Record<string, unknown>
  const show = async (next: typeof shown) => { shown = next; parent!.rerender(); await settle() }
  await settle()
  expect(Number.parseFloat(String(place().height))).toBeCloseTo(1560 / 1434 * 100)
  expect(preview.mock.calls.at(-1)![1]).not.toHaveProperty('lyrics')
  await show({ still: true, settings: { layout: 'panel', lyrics: false } })
  expect(preview.mock.calls.at(-1)![1]).toMatchObject({ lyrics: false })
  await show({ still: false, settings: { layout: 'panel' } })
  expect(place()).toEqual({ backgroundColor: '#E9ECF2' })
  await show({ still: true, settings: { layout: 'tall' } })
  expect(place()).toEqual({ backgroundColor: '#E9ECF2' })
})

it('세로 레이아웃끼리 바꾸면 새 비주얼라이저 자료가 올 때까지 앞 화면을 통째로 남긴다', async () => {
  const layouts: Record<string, SceneLayout> = {
    panel: { ...tallLayout, name: 'panel', picture: [312, 94, 692, 404] },
    cinema: { ...tallLayout, name: 'cinema', picture: [0, 82, 720, 488] }
  }
  const api = { previewSubtitles: vi.fn(async (_id: string, { layout = '' }: { layout?: string }) => ({ ass: `${layout} 가사`, layout: layouts[layout] })), previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let layout: MonitorSettings['layout'] = 'panel'
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, layout, squareView: 'radar', background: 'image' }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  const live = () => element(parent!.tree, (item) => item.type === LiveVisualizer).props
  const arrive = async (arrival: SceneArrival) => { (live().onArrival as (arrival: SceneArrival) => void)(arrival); await parent!.flush() }
  const shown = () => [
    element(parent!.tree, (item) => typeof item.type === 'function' && item.type.name === 'SubtitleCanvas').props.ass,
    (element(parent!.tree, (item) => item.type === 'img').props.style as { width: string }).width,
    live().shownLayout
  ]
  await settle(); await arrive({ layout: 'panel' })
  const before = ['panel 가사', `${380 / 720 * 100}%`, 'panel']
  expect(shown()).toEqual(before)
  layout = 'cinema'; parent.rerender(); await parent.flush(); await arrive(null); await settle()
  expect(shown()).toEqual(before)
  await arrive({ layout: 'cinema' })
  expect(shown()).toEqual(['cinema 가사', '100%', 'cinema'])
  expect(String(element(parent.tree, (item) => item.props['data-testid'] === 'editor-monitor-stage').props.className)).toContain('aspect-[6/13]')
})

it('칸 나눈 가로 화면을 전체 배경으로 바꾸면 새 미리보기가 올 때까지 그림과 바탕색을 함께 남긴다', async () => {
  const api = { previewSubtitles: vi.fn(async (_id: string, { layout }: { layout?: string }) => layout ? { ass: '가사', layout: tallLayout } : { ass: '가사' }) } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let layout: MonitorSettings['layout'] = 'tall'
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song: { ...song, preview_video: 'none' }, settings: { ...settings, layout, background: 'source' }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  const ground = () => element(parent!.tree, (item) => item.props['data-testid'] === 'editor-monitor-stage').props.style
  const notice = () => element(parent!.tree, (item) => String(item.props.className).startsWith('absolute inset-0 flex flex-col')).props.style
  await parent.flush()
  expect(notice()).toEqual({ backgroundColor: '#101418' })
  await settle()
  const placed = notice()
  expect(placed).not.toEqual({ backgroundColor: '#101418' })
  layout = undefined; parent.rerender(); await parent.flush()
  expect(ground()).toEqual({ backgroundColor: '#E9ECF2' })
  expect(notice()).toEqual(placed)
  await settle()
  expect(ground()).toEqual({ backgroundColor: '#101418' })
})

it('바탕이 어두운 전체 배경과 밝은 세로 화면을 오갈 때 앞 화면의 바탕색을 남기지 않는다', async () => {
  const panel: SceneLayout = { ...tallLayout, name: 'panel', picture: [312, 94, 692, 404] }
  const api = { previewSubtitles: vi.fn(async (_id: string, { layout }: { layout?: string }) => layout === 'panel' ? { ass: '세로 가사', layout: panel } : { ass: '가로 가사' }), previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  const [dark, light] = [{ backgroundColor: '#101418' }, { backgroundColor: '#E9ECF2' }]
  for (const canvas of ['#E9ECF2', undefined]) {
    let layout: MonitorSettings['layout']
    parent = new HookHarness(() => {
      const tree = Monitor({ api, song, settings: { ...settings, layout, background: 'solid' }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache, canvas: layout && canvas })
      setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
      return tree
    })
    const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
    const ground = () => element(parent!.tree, (item) => item.props['data-testid'] === 'editor-monitor-stage').props.style
    await settle()
    expect(ground()).toEqual(dark)
    layout = 'panel'; parent.rerender(); await parent.flush()
    expect(ground()).toEqual({ backgroundColor: canvas })
    await settle()
    expect(ground()).toEqual(light)
    layout = undefined; parent.rerender(); await parent.flush()
    expect(ground()).toEqual(dark)
    await settle()
    expect(ground()).toEqual(dark)
    parent.unmount()
  }
})

it('띠는 그림과 원본 영상을 흑백으로 보이고, 영상을 만드는 동안의 안내에는 걸지 않는다', async () => {
  const strip: SceneLayout = { ...tallLayout, name: 'strip', picture: [836, 148, 1252, 500], ruled: true, gray_contrast: 1.15 }
  const api = { previewSubtitles: vi.fn().mockResolvedValue({ ass: null, overflow: 0, layout: strip }), previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let background: 'image' | 'source' = 'image'
  let ready = false
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song: { ...song, preview_video: ready ? 'ready' : 'none' }, settings: { ...settings, layout: 'strip', background }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  const place = { left: `${836 / 1280 * 100}%`, top: `${148 / 720 * 100}%`, width: '32.5%', height: `${352 / 720 * 100}%` }
  await settle()
  expect(element(parent.tree, (item) => item.type === 'img').props.style).toEqual({ ...place, filter: 'grayscale(1) contrast(1.15)' })
  background = 'source'; parent.rerender(); await settle()
  expect(element(parent.tree, (item) => item.type === 'div' && String(item.props.className).includes('flex-col')).props.style).toEqual({ ...place, backgroundColor: '#101418' })
  expect(element(parent.tree, (item) => item.type === 'div' && String(item.props.className).startsWith('flex flex-col')).props.className).toContain('relative z-10 bg-inherit')
  ready = true; parent.rerender(); await settle()
  expect(element(parent.tree, (item) => item.type === 'video').props.style).toEqual({ ...place, filter: 'grayscale(1) contrast(1.15)' })
})

const collageLayout: SceneLayout = { ...tallLayout, name: 'collage', picture: [28, 28, 268, 240], closeup: { box: [28, 268, 148, 636], zoom: 1.7, focus: [0.8, 0.85] } }
it('콜라주는 같은 그림을 확대한 칸을 하나 더 놓고, 원본 영상이면 그 영상을 따라 그린다', async () => {
  const preview = vi.fn().mockResolvedValue({ ass: null, overflow: 0, layout: collageLayout })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let changes: Partial<MonitorSettings> = { background: 'image' }
  let ready = false
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song: { ...song, preview_video: ready ? 'ready' : 'none' }, settings: { ...settings, layout: 'collage', ...changes }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  const closeup = () => findElement(parent!.tree, (item) => item.type === PictureCloseup)
  const drawn = () => { const { type, props } = closeup()!; return (type as typeof PictureCloseup)(props as unknown as Parameters<typeof PictureCloseup>[0]) as Element }
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  await parent.flush()
  expect(closeup()).toBeUndefined()
  await settle()
  expect(drawn().props.style).toMatchObject({ left: '2.1875%', top: `${268 / 720 * 100}%`, width: '9.375%', height: `${368 / 720 * 100}%` })
  expect(element(drawn(), (item) => item.type === 'img').props).toMatchObject({ src: 'image', style: { transform: 'scale(1.7)', transformOrigin: '80% 85%' } })
  changes = { background: 'source' }; parent.rerender(); await settle()
  expect(drawn().props.style).toMatchObject({ backgroundColor: '#101418' })
  expect(findElement(drawn(), (item) => item.type === VideoEcho)).toBeUndefined()
  ready = true; parent.rerender(); await settle()
  expect(element(drawn(), (item) => item.type === VideoEcho).props.style).toEqual({ transform: 'scale(1.7)', transformOrigin: '80% 85%' })
  preview.mockResolvedValue({ ass: null, overflow: 0, layout: tallLayout })
  changes = { background: 'source', layout: 'tall' }; parent.rerender(); await settle()
  expect(closeup()).toBeUndefined()
})

it('확대한 칸은 원본 영상의 새 장면마다 다시 그리고, 사라지면 멈춘다', async () => {
  vi.stubGlobal('HTMLMediaElement', { HAVE_CURRENT_DATA: 2 })
  const frames = new Map<number, () => void>()
  let requested = 0
  const player = { videoWidth: 1920, videoHeight: 1080, readyState: 2, requestVideoFrameCallback: (call: () => void) => { frames.set(++requested, call); return requested }, cancelVideoFrameCallback: (id: number) => frames.delete(id) }
  const drawImage = vi.fn()
  const surface = { width: 300, height: 150, getContext: () => ({ drawImage }) }
  const ref = { current: player as unknown as HTMLVideoElement }
  parent = new HookHarness(() => {
    const tree = VideoEcho({ video: ref, className: '', style: {} })
    setRef(tree as Element, surface)
    return tree
  })
  await parent.flush()
  expect([surface.width, surface.height]).toEqual([1920, 1080])
  expect(drawImage).toHaveBeenCalledTimes(1)
  for (const drawn of [2, 3]) {
    const [id, call] = [...frames][0]!
    frames.delete(id); call()
    expect(drawImage).toHaveBeenCalledTimes(drawn)
    expect(frames.size).toBe(1)
  }
  expect(drawImage).toHaveBeenLastCalledWith(player, 0, 0, 1920, 1080)
  parent.unmount(); parent = undefined
  expect(frames.size).toBe(0)
})

it('세로 그림의 첫 미리보기가 실패하면 그림을 숨긴 채로 두지 않는다', async () => {
  const preview = vi.fn().mockRejectedValue(new Error('실패'))
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, layout: 'tall', background: 'image' }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  const picture = () => element(parent!.tree, (item) => item.type === 'img').props.style
  await parent.flush()
  expect(picture()).toEqual({ visibility: 'hidden' })
  await vi.advanceTimersByTimeAsync(150); await parent.flush()
  expect(preview).toHaveBeenCalled()
  expect(picture()).toBeUndefined()
})

it('새 레이아웃의 장면을 받지 못하면 기다리지 않고 새 화면으로 바꾼다', async () => {
  const preview = vi.fn(async (_id: string, { layout }: { layout?: string }) => layout ? { ass: '가사', layout: tallLayout } : { ass: '가사' })
  const api = { previewSubtitles: preview, previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  let layout: MonitorSettings['layout'] = undefined
  parent = new HookHarness(() => {
    const tree = Monitor({ api, song, settings: { ...settings, layout, background: 'image', squareView: 'radar', wideView: 'bars' }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache })
    setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
    return tree
  })
  const settle = async () => { await parent!.flush(); await vi.advanceTimersByTimeAsync(150); await parent!.flush() }
  const live = () => element(parent!.tree, (item) => item.type === LiveVisualizer).props
  await settle()
  layout = 'tall'; parent.rerender(); await settle()
  expect(live()).toMatchObject({ layout: 'tall', shownLayout: undefined })
  ;(live().onArrival as (arrival: SceneArrival) => void)('failed'); await parent.flush()
  expect(live().shownLayout).toBe('tall')
})

it('편집 미리보기에만 고르기 버튼을 자막보다 위, 전체 화면 버튼보다 아래에 놓고, 칸이 모두 꺼져도 자리를 받아 둔다', async () => {
  const tallSlots = { square: [962, 28, 1252, 318], wide: [296, 420, 934, 636] }
  const areas = { lyrics: [296, 28, 934, 392], pictures: [[28, 28, 268, 636]], slots: tallSlots }
  const api = { previewSubtitles: vi.fn().mockResolvedValue({ ass: '가사', overflow: 0, layout: tallLayout, areas }), previewVideoUrl: () => 'video', previewBackgroundUrl: () => 'image' } as unknown as Api
  const fontCache = new SubtitleFontCache()
  const onPick = vi.fn()
  const scene = { data: { boxes: {}, layout: tallLayout }, views: { square: 'off', wide: 'off' } } as unknown as ShownScene
  const shown = async (picking: boolean, changes: Partial<MonitorSettings> = {}) => {
    parent?.unmount()
    parent = new HookHarness(() => {
      const tree = Monitor({ api, song, settings: { ...settings, layout: 'tall', background: 'image', squareView: 'off', wideView: 'off', ...changes }, draft: [], semitones: 0, audio, playing: false, position: 0, reloadKey: null, proxyFailed: false, fontCache, fill: !picking, onPick: picking ? onPick : undefined })
      setRef(element(tree, (item) => item.props['data-testid'] === 'editor-monitor-stage'), stage)
      return tree
    })
    await parent.flush(); await vi.advanceTimersByTimeAsync(150); await parent.flush()
    const live = findElement(parent.tree, (item) => item.type === LiveVisualizer)
    ;(live?.props.onShown as ((scene: ShownScene) => void) | undefined)?.(scene); await parent.flush()
    const children = (element(parent.tree, (item) => item.props['data-testid'] === 'editor-monitor-stage').props.children as unknown[]).filter(Boolean) as Element[]
    return children.map((item) => typeof item.type === 'function' ? item.type.name : item.type)
  }
  const order = await shown(true)
  expect(order.indexOf('PickButtons')).toBeGreaterThan(order.indexOf('SubtitleCanvas'))
  expect(order.indexOf('PickButtons')).toBeLessThan(order.lastIndexOf('div'))
  expect(element(parent!.tree, (item) => item.type === PickButtons).props).toEqual({ areas, layout: 'tall', scene, onPick })
  expect(element(parent!.tree, (item) => item.type === LiveVisualizer).props.slots).toBe(tallSlots)
  Object.assign(document, { documentElement: { requestFullscreen: async () => {} } })
  ;(element(parent!.tree, (item) => item.props.label === '전체 화면').props.onClick as () => void)(); await parent!.flush()
  expect(element(parent!.tree, (item) => item.props.label === '전체 화면 끝내기')).toBeDefined()
  expect(element(parent!.tree, (item) => item.props['data-stage-full'] === '')).toBeDefined()
  expect(findElement(parent!.tree, (item) => item.type === PickButtons)).toBeUndefined()
  expect(await shown(false)).not.toContain('LiveVisualizer')
  const practice = await shown(false, { squareView: 'radar' })
  expect(practice).toContain('LiveVisualizer')
  expect(practice).not.toContain('PickButtons')
})
