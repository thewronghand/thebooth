import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findElement, HookHarness, type Element } from './hookHarness'

type Listener = (event?: { name: string }) => void
const phone = vi.hoisted(() => ({ granted: true, listeners: new Map<string, Listener>() }))
const engine = vi.hoisted(() => ({ currentTime: 0, duration: 60, playing: false, onEnd: null, context: { state: 'running', suspend: vi.fn(async () => {}) }, play: vi.fn(), pause: vi.fn(), seek: vi.fn(), close: vi.fn(async () => {}), setSemitones: vi.fn(), setVocals: vi.fn(), setGuide: vi.fn() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/phone/native', () => ({
  stage: {
    claimSound: async () => ({ granted: phone.granted }),
    getOutput: async () => ({ name: '' }),
    addListener: async (event: string, listener: Listener) => { phone.listeners.set(event, listener); return { remove: async () => {} } }
  },
  stopWith: () => {}
}))
vi.mock('@/phone/practiceSound', () => ({ openPracticeSound: async () => engine }))
import { Monitor } from '@/features/editor/Monitor'
import { SYNC_LIMIT } from '@/phone/syncMemory'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import { IconAction } from '@/features/songs/IconAction'
import type { PracticeView } from '@/phone/practiceScreenSource'
import { Singing } from '@/phone/Singing'
import { SyncPanel } from '@/phone/SyncPanel'

const file = { projectId: 'a'.repeat(32), notes: [[0, 1, 60]], options: { semitones: -2, vocals: false, guide: true } } as unknown as PracticeFile
let harness: HookHarness
let stored: Map<string, string>
let visibility: Set<() => void>
let page: { hidden: boolean }

async function flush() { for (let i = 0; i < 6; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); await harness.flush() } }
const find = (predicate: (item: Element) => boolean) => findElement(harness.tree, predicate)
const button = (label: string) => find((item) => item.type === IconAction && item.props.label === label)
const press = async (label: string) => { (button(label)!.props.onClick as () => void)(); await flush() }

beforeEach(async () => {
  vi.clearAllMocks(); phone.granted = true; phone.listeners.clear(); stored = new Map()
  Object.assign(engine, { currentTime: 0, playing: false })
  engine.play.mockImplementation(async (at: number) => { engine.playing = true; engine.currentTime = at })
  engine.pause.mockImplementation(() => { engine.playing = false; return engine.currentTime })
  page = { hidden: false }; visibility = new Set()
  vi.stubGlobal('document', { get hidden() { return page.hidden }, addEventListener: (type: string, listener: () => void) => { if (type === 'visibilitychange') visibility.add(listener) }, removeEventListener: (_type: string, listener: () => void) => { visibility.delete(listener) } })
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) } }, setTimeout, clearTimeout, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} })
  harness = new HookHarness(() => Singing({ file, view: {} as PracticeView, onBack: () => {} }))
  await flush()
})
afterEach(() => { harness.unmount(); vi.unstubAllGlobals() })

describe('폰에서 부르기', () => {
  it('전화나 이어폰 분리로 소리가 끊기면 멈추고 저절로 다시 재생하지 않는다', async () => {
    await press('재생'); expect(button('일시 정지')).toBeDefined()
    phone.listeners.get('interrupted')!(); await flush()
    expect(engine.pause).toHaveBeenCalledOnce(); expect(button('재생')).toBeDefined()
    expect(engine.play).toHaveBeenCalledOnce()
  })

  it('다른 앱으로 나가면 멈춘다', async () => {
    await press('재생')
    page.hidden = true; for (const listener of [...visibility]) listener(); await flush()
    expect(engine.pause).toHaveBeenCalledOnce()
  })

  it('다른 앱이 소리를 쓰고 있으면 재생하지 않고 이유를 알린다', async () => {
    phone.granted = false
    await press('재생')
    expect(engine.play).not.toHaveBeenCalled()
    expect(JSON.stringify(find((item) => item.props.role === 'alert')!.props.children)).toContain('다른 앱이 소리를 쓰고 있어')
  })

  it('키를 바꾸면 소리와 화면에 반영하고 곡별로 기억한다', async () => {
    await press('키 높이기')
    expect(engine.setSemitones).toHaveBeenCalledWith(-1)
    expect(find((item) => item.type === Monitor)!.props.semitones).toBe(-1)
    expect([...stored.values()].join()).toContain('"semitones":-1')
  })

  it('싱크 값만큼 화면을 늦추고, 소리 나는 기기가 바뀌면 그 기기의 값을 쓴다', async () => {
    const shown = () => (find((item) => item.type === Monitor)!.props.audio as { current: { currentTime: number } }).current.currentTime
    const change = async (value: number) => { (find((item) => item.type === SyncPanel)!.props.onChange as (value: number) => void)(value); await flush() }
    engine.currentTime = 10
    await press('싱크'); await change(200)
    expect(shown()).toBeCloseTo(9.8)
    phone.listeners.get('output')!({ name: '블루투스 스피커' }); await flush()
    expect(shown()).toBe(10)
    await change(-SYNC_LIMIT); expect(shown()).toBe(11)
    phone.listeners.get('output')!({ name: '' }); await flush()
    expect(shown()).toBeCloseTo(9.8)
  })
})
