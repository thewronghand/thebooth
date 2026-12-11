import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Api, Song, TimingBlock } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))

import { ReasonButton } from '@/components/ReasonButton'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { Timeline } from '@/features/editor/Timeline'
import { SeekBar } from '@/features/editor/SeekBar'
import type { LaneMutes } from '@/features/editor/LaneHeads'
import { PanelSeparator } from '@/features/editor/PanelSeparator'
import { IconAction } from '@/features/songs/IconAction'
import { LAYOUT_KEY } from '@/features/editor/panelLayout'

const song: Song = { id: '20261113-abcdef', title: '곡', added_at: null, unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null }
const row: TimingBlock = { index: 0, key: 'a', occurrence: 0, text: '가나', show: 1, hide: 3, modified: false, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] }
const wave = { duration: 10, points: 2, values: [[0, 0], [0, 0]] }
let harness: HookHarness | undefined
let narrow = false
let stored: Map<string, string>
let api: Api

function find(predicate: (item: Element) => boolean): Element | undefined { return findElement(harness!.tree as ReactNode, predicate) }
function get(predicate: (item: Element) => boolean): Element {
  const found = find(predicate)
  if (!found) throw new Error('요소가 없습니다.')
  return found
}
const separator = (label: string) => find((item) => item.type === PanelSeparator && item.props.label === label)
const inspector = () => get((item) => item.type === 'aside' && item.props['aria-label'] === '편집기 설정')
const timeline = () => get((item) => item.type === Timeline)
function call(item: Element, name: string, value?: unknown): void { (item.props[name] as (value?: unknown) => void)(value) }
async function mount(): Promise<void> {
  harness = new HookHarness(() => EditorScreen({ api, song, busy: false, visible: true, initialIndex: 0, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true }))
  await harness.flush(); await harness.flush()
}
async function sync(): Promise<void> { await harness!.flush() }

beforeEach(() => {
  vi.useFakeTimers(); narrow = false; stored = new Map()
  const localStorage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) }, removeItem: (key: string) => { stored.delete(key) } }
  vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, localStorage, setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(fn, 16), cancelAnimationFrame: clearTimeout, matchMedia: () => ({ get matches() { return narrow }, addEventListener: () => {}, removeEventListener: () => {} }), addEventListener: () => {}, removeEventListener: () => {} })
  api = { getEditorTiming: vi.fn().mockResolvedValue({ blocks: [row] }), getWaveform: vi.fn().mockResolvedValue(wave), getNotes: vi.fn().mockResolvedValue({ notes: [] }), getWaveformRange: vi.fn().mockResolvedValue({ ...wave, start: 0, end: 10 }), audioUrl: () => '' } as unknown as Api
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

describe('편집기 패널 크기', () => {
  it('넓은 창에서는 두 경계를 보이고 저장값이 없으면 지금 크기로 시작한다', async () => {
    await mount()
    const vertical = separator('인스펙터 폭 조절')!
    expect(vertical.props.orientation).toBe('vertical'); expect(vertical.props.value).toBe(320)
    expect(vertical.props.min).toBe(260); expect(vertical.props.max).toBe(560)
    expect(inspector().props.style).toEqual({ width: 320 })
    const horizontal = separator('타임라인 높이 조절')!
    expect(horizontal.props.orientation).toBe('horizontal'); expect(horizontal.props.min).toBe(112)
    expect(horizontal.props.value).toBe(152)
    expect(timeline().props.detailHeight).toBeUndefined()
  })
  it('인스펙터 폭은 끄는 동안 저장하지 않고 놓을 때 저장하며 두 번 누르면 저장값을 지운다', async () => {
    await mount()
    call(separator('인스펙터 폭 조절')!, 'onPreview', 450); await sync()
    expect(inspector().props.style).toEqual({ width: 450 }); expect(stored.has(LAYOUT_KEY)).toBe(false)
    call(separator('인스펙터 폭 조절')!, 'onPreview', null); call(separator('인스펙터 폭 조절')!, 'onCommit', 450); await sync()
    expect(inspector().props.style).toEqual({ width: 450 })
    expect(JSON.parse(stored.get(LAYOUT_KEY)!)).toEqual({ inspectorWidth: 450 })
    call(separator('인스펙터 폭 조절')!, 'onReset'); await sync()
    expect(inspector().props.style).toEqual({ width: 320 }); expect(stored.has(LAYOUT_KEY)).toBe(false)
  })
  it('타임라인 높이를 저장하고 상세 트랙에 넘기며 다른 저장값을 지우지 않는다', async () => {
    stored.set(LAYOUT_KEY, JSON.stringify({ inspectorWidth: 300 }))
    await mount()
    call(separator('타임라인 높이 조절')!, 'onPreview', 260); await sync()
    expect(timeline().props.detailHeight).toBe(260); expect(JSON.parse(stored.get(LAYOUT_KEY)!)).toEqual({ inspectorWidth: 300 })
    call(separator('타임라인 높이 조절')!, 'onPreview', null); call(separator('타임라인 높이 조절')!, 'onCommit', 260); await sync()
    expect(JSON.parse(stored.get(LAYOUT_KEY)!)).toEqual({ inspectorWidth: 300, timelineHeight: 260 })
    call(separator('타임라인 높이 조절')!, 'onReset'); await sync()
    expect(timeline().props.detailHeight).toBeUndefined(); expect(JSON.parse(stored.get(LAYOUT_KEY)!)).toEqual({ inspectorWidth: 300 })
  })
  it('클립은 처음에 켜져 있고, 끄면 다른 저장값을 지우지 않고 저장해 다시 열어도 꺼져 있다', async () => {
    stored.set(LAYOUT_KEY, JSON.stringify({ inspectorWidth: 300 }))
    await mount()
    expect(timeline().props.snap).toBe(true)
    call(timeline(), 'onSnapChange', false); await sync()
    expect(timeline().props.snap).toBe(false); expect(JSON.parse(stored.get(LAYOUT_KEY)!)).toEqual({ inspectorWidth: 300, snap: false })
    harness!.unmount(); await mount()
    expect(timeline().props.snap).toBe(false)
  })
  it('재생 여부와 믹서의 음소거를 타임라인에 잇는다', async () => {
    vi.stubGlobal('document', { hidden: false, addEventListener: () => {}, removeEventListener: () => {} })
    const node = () => ({ gain: { value: 1 }, connect: () => {}, disconnect: () => {}, start: () => {}, stop: () => {} })
    vi.stubGlobal('AudioContext', class { currentTime = 0; destination = {}; createGain = node; createBufferSource = node; decodeAudioData = async () => ({ duration: 10 }); resume = async () => {}; close = async () => {} })
    Object.assign(api, { mixerTrack: async () => ({ data: new ArrayBuffer(1), gain: 1 }), previewPeak: async () => ({ reduction_db: 0 }) })
    await mount()
    await vi.advanceTimersByTimeAsync(300); await sync()
    expect(timeline().props.stopped).toBe(true)
    const press = () => call(get((item) => item.type === IconAction && (item.props.icon === 'play' || item.props.icon === 'pause')), 'onClick')
    press(); await sync(); await sync()
    expect(timeline().props.stopped).toBe(false)
    press(); await sync()
    expect(timeline().props.stopped).toBe(true)
    const mutes = () => timeline().props.mutes as LaneMutes
    expect(mutes()).toMatchObject({ muted: { vocals: false, mr: false, original: true }, reason: null })
    mutes().onToggle('vocals'); await sync()
    expect(mutes().muted).toEqual({ vocals: true, mr: false, original: true })
  })
  it('저장값으로 다시 열리고 큰 저장값은 화면에서만 최대 안으로 줄인다', async () => {
    stored.set(LAYOUT_KEY, JSON.stringify({ inspectorWidth: 500, timelineHeight: 3000 }))
    await mount()
    expect(inspector().props.style).toEqual({ width: 500 })
    const max = separator('타임라인 높이 조절')!.props.max as number
    expect(timeline().props.detailHeight).toBe(max)
    expect(JSON.parse(stored.get(LAYOUT_KEY)!)).toEqual({ inspectorWidth: 500, timelineHeight: 3000 })
  })
  it('깨진 저장값과 저장소 예외는 기본값으로 연다', async () => {
    stored.set(LAYOUT_KEY, '{깨짐')
    await mount()
    expect(inspector().props.style).toEqual({ width: 320 })
    harness!.unmount()
    vi.stubGlobal('window', { ...window, get localStorage(): Storage { throw new Error('막힘') } })
    await mount()
    expect(inspector().props.style).toEqual({ width: 320 })
    call(separator('인스펙터 폭 조절')!, 'onCommit', 400); await sync()
    expect(inspector().props.style).toEqual({ width: 400 })
  })
  it('서랍 모드에서는 세로 경계를 숨기고 모니터를 접으면 가로 경계도 숨긴다', async () => {
    narrow = true; await mount()
    expect(separator('인스펙터 폭 조절')).toBeUndefined()
    expect(separator('타임라인 높이 조절')).toBeDefined()
    call(get((item) => item.props.children === '모니터 접기' && typeof item.props.onClick === 'function'), 'onClick'); await sync()
    expect(separator('타임라인 높이 조절')).toBeUndefined()
    expect(timeline().props.fill).toBe(true)
  })
  it('재생 컨트롤 줄에 곡 전체 탐색 바를 두고 옮길 때마다 상세 보기에 따라가기를 알린다', async () => {
    await mount()
    const controls = get((item) => item.props['aria-label'] === '재생 컨트롤')
    const bar = findElement(controls.props.children as ReactNode, (item) => item.type === SeekBar)!
    expect(bar.props.duration).toBe(10); expect(bar.props.position).toBe(0)
    const before = timeline().props.reveal as number
    call(bar, 'onBegin'); call(bar, 'onMove', 6); await sync()
    expect(get((item) => item.type === SeekBar).props.position).toBe(6)
    expect(timeline().props.position).toBe(6)
    expect(timeline().props.reveal).toBe(before + 1)
    call(get((item) => item.type === SeekBar), 'onEnd', 7); await sync()
    expect(timeline().props.position).toBe(7); expect(timeline().props.reveal).toBe(before + 2)
  })
  it.each([[80, true, 216], [200, false, null]] as const)('타임라인 최대는 모니터 접힘 판단과 같은 기준으로 잰다 (상단 %ipx)', async (headerHeight, fits, max) => {
    stored.set(LAYOUT_KEY, JSON.stringify({ timelineHeight: 3000 }))
    let finish!: (value: typeof wave) => void
    ;(api.getWaveform as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await mount()
    const rect = (height: number) => ({ style: {}, getBoundingClientRect: () => ({ height, width: 800, left: 0 }) })
    const attach = (predicate: (item: Element) => boolean, value: object) => { (get(predicate).props.ref as { current: unknown }).current = value }
    attach((item) => item.type === 'header', rect(headerHeight))
    attach((item) => item.props['aria-label'] === '재생 컨트롤', rect(40))
    attach((item) => item.type === 'div' && item.props.className === undefined && typeof item.props.ref === 'object' && item.props.ref !== null, rect(100))
    attach((item) => typeof item.props.className === 'string' && item.props.className.startsWith('relative flex min-h-0 flex-col'), { ...rect(300), querySelector: () => rect(152) })
    finish(wave); await sync(); await sync()
    if (fits) {
      expect(separator('타임라인 높이 조절')!.props.max).toBe(max)
      expect(timeline().props.detailHeight).toBe(max)
      expect(760 - headerHeight - 40 - 100 - 148 - (max ?? 0)).toBe(176)
      expect(get((item) => item.type === ReasonButton).props).toMatchObject({ children: '모니터 접기', disabled: false, reason: null })
    } else {
      expect(get((item) => item.type === ReasonButton).props).toMatchObject({ children: '모니터 펼치기', disabled: true, reason: '공간이 부족해 펼칠 수 없습니다.' })
      expect(separator('타임라인 높이 조절')).toBeUndefined()
      expect(timeline().props.fill).toBe(true)
    }
  })
})
