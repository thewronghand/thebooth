import { afterEach, expect, it, vi } from 'vitest'
import type { Api, Song } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

const counter = vi.hoisted(() => ({ effects: 0, matchMedia: 0, setPosition: undefined as undefined | ((value: number) => void) }))
vi.mock('react', async (original) => {
  const harness = await import('./hookHarness')
  return {
    ...await original<typeof import('react')>(), ...harness,
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => harness.useEffect(() => { counter.effects += 1; return fn() }, deps),
    useLayoutEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => harness.useLayoutEffect(() => { counter.effects += 1; return fn() }, deps)
  }
})
const mixer = vi.hoisted(() => ({ pause: () => {}, controls: { vocals: { enabled: true }, mr: { enabled: true }, original: { enabled: false } } }))
vi.mock('@/features/editor/useMixer', () => ({ useMixer: (args: { setPosition: (value: number) => void }) => { counter.setPosition = args.setPosition; return { clock: null, mixer } } }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))
vi.mock('@/components/runningCloseToast', () => ({ warnCloseWhileRunning: vi.fn(), useRunningCloseToast: () => vi.fn() }))
import { EditorScreen } from '@/features/editor/EditorScreen'
import { Timeline } from '@/features/editor/Timeline'

let parent: HookHarness | undefined
afterEach(() => { parent?.unmount(); parent = undefined; vi.unstubAllGlobals() })

const song = { id: 'song', title: '곡', added_at: null, unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null, background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null } as unknown as Song
function screenProps() {
  const api = { getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }), getNotes: vi.fn().mockResolvedValue({ notes: [], auto: [], edited: false }), audioUrl: () => '' } as unknown as Api
  return {
    api, song, busy: false, visible: true, initialIndex: null, reloadKey: null, jobProgress: null,
    onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true, onStartProxy: async () => true,
    registerLeaveGuard: () => Object.assign(() => {}, { changed: () => {} }), registerTasteBridge: () => () => {}
  }
}

it('창 높이가 640 아래로 줄면 resize 때 다시 재서 낮은 화면 배치로 바꾼다(렌더마다 재지 않는다)', async () => {
  const resize = new Set<() => void>()
  const stub = { innerHeight: 760, innerWidth: 1200, setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(fn, 16), cancelAnimationFrame: clearTimeout, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }), addEventListener: (type: string, listener: () => void) => { if (type === 'resize') resize.add(listener) }, removeEventListener: (type: string, listener: () => void) => { if (type === 'resize') resize.delete(listener) } }
  vi.stubGlobal('window', stub)
  const props = screenProps()
  parent = new HookHarness(() => EditorScreen(props))
  for (let i = 0; i < 4; i += 1) await parent.flush()
  const compact = () => findElement(parent!.tree, (item) => item.type === Timeline)?.props.compact
  expect(compact()).toBe('normal')
  stub.innerHeight = 500
  for (const listener of [...resize]) listener()
  await parent.flush()
  expect(compact()).toBe('short')
})

it('재생 중 위치만 바뀌는 커밋에서는 최신 값 갱신(편집기 1·확인 창 1)만 다시 돌고 matchMedia를 새로 만들지 않는다', async () => {
  vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(fn, 16), cancelAnimationFrame: clearTimeout, matchMedia: () => { counter.matchMedia += 1; return { matches: false, addEventListener: () => {}, removeEventListener: () => {} } }, addEventListener: () => {}, removeEventListener: () => {} })
  const props = screenProps()
  parent = new HookHarness(() => EditorScreen(props))
  for (let i = 0; i < 4; i += 1) await parent.flush()
  expect(counter.matchMedia).toBe(1)
  for (let step = 1; step <= 3; step += 1) {
    counter.effects = 0; counter.matchMedia = 0
    counter.setPosition!(step); await parent.flush()
    expect(counter.effects).toBe(2)
    expect(counter.matchMedia).toBe(0)
  }
})
