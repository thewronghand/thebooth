import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findElement, HookHarness, type Element } from './hookHarness'

type Listener = (event?: { name: string }) => void
type Sound = { at: number; pcm: Int16Array<ArrayBuffer> }
const phone = vi.hoisted(() => ({ granted: true, listeners: new Map<string, Listener>(), discard: vi.fn(async () => {}), watchOutputDelay: vi.fn(async () => {}), stopOutputDelay: vi.fn(async () => {}), speakerDelay: vi.fn(async () => ({})) }))
const mic = vi.hoisted(() => ({ stop: vi.fn(), open: vi.fn(), sound: null as ((sound: Sound) => void) | null }))
const engine = vi.hoisted(() => ({ currentTime: 0, duration: 60, playing: false, onEnd: null, notes: [[0, 1, 60]], output: {}, heardBetween: (from: number, until: number) => [{ from, until, position: from, semitones: 0, vocals: false }], heardAt: () => null, context: { state: 'running', currentTime: 0, outputLatency: 0, suspend: vi.fn(async () => {}) }, play: vi.fn(), pause: vi.fn(), seek: vi.fn(), close: vi.fn(async () => {}), setSemitones: vi.fn(), setVocals: vi.fn(), setGuide: vi.fn() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/phone/native', () => ({
  stage: {
    claimSound: async () => ({ granted: phone.granted }),
    getOutput: async () => ({ name: '' }),
    watchOutputDelay: phone.watchOutputDelay,
    speakerDelay: phone.speakerDelay,
    stopOutputDelay: phone.stopOutputDelay,
    addListener: async (event: string, listener: Listener) => { phone.listeners.set(event, listener); return { remove: async () => {} } }
  },
  stopWith: () => {}
}))
vi.mock('@/phone/recording/phoneDesk', async () => ({ phoneDesk: new (await import('@/features/practice/recording/recordingStore')).RecordingDesk({ start: async () => 'one', append: async () => {}, discard: phone.discard }, { tailSeconds: 2 }) }))
vi.mock('@/phone/recording/phoneMics', () => ({ phoneMics: (_output: unknown, missedOutput: () => number) => ({ latencyKey: (id: string) => id, followsVoice: true, missedOutput }) }))
vi.mock('@/features/practice/mic/micInput', async (original) => ({
  ...await original<typeof import('@/features/practice/mic/micInput')>(),
  MicInput: { open: async (...[, , , { onSound }]: [unknown, unknown, string, { onSound: (sound: Sound) => void }]) => { mic.open(); mic.sound = onSound; return { deviceId: 'default', latency: 0, measuredDelay: null, stop: mic.stop } } }
}))
vi.mock('@/phone/practiceSound', () => ({ openPracticeSound: async () => engine }))
import { Monitor } from '@/features/editor/Monitor'
import { SeekBar } from '@/features/editor/SeekBar'
import { SYNC_LIMIT } from '@/phone/syncMemory'
import type { PracticeFile } from '@/features/practice/file/practiceFile'
import { IconAction } from '@/features/songs/IconAction'
import type { PracticeView } from '@/phone/practiceScreenSource'
import { PhoneModal } from '@/phone/PhoneModal'
import { phoneDesk } from '@/phone/recording/phoneDesk'
import { Singing } from '@/phone/Singing'
import { SyncPanel } from '@/phone/SyncPanel'
import { CANVAS } from './fixtures/canvasColors'

const file = { projectId: 'a'.repeat(32), notes: [[0, 1, 60]], options: { semitones: -2, vocals: false, guide: true } } as unknown as PracticeFile
const VIEW = { settings: {}, upright: null } as PracticeView
const UPRIGHT_VIEW = { song: { title: '종이배 놀이' }, settings: {}, upright: { settings: { layout: 'panel' }, canvas: CANVAS } } as PracticeView
const TALL_VIEW = { settings: { layout: 'tall' }, upright: null } as PracticeView
const COLLAGE_VIEW = { settings: { layout: 'collage' }, upright: null } as PracticeView
const STRIP_VIEW = { settings: { layout: 'strip' }, upright: null } as PracticeView
const SHEET_VIEW = { settings: { layout: 'sheet' }, upright: null } as PracticeView
let harness: HookHarness
let stored: Map<string, string>
let visibility: Set<() => void>
let page: { hidden: boolean }
let standing: boolean
let turned: Set<() => void>
const turn = async (upright: boolean) => { standing = upright; for (const listener of [...turned]) listener(); await flush() }

async function flush() { for (let i = 0; i < 6; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); await harness.flush() } }
const find = (predicate: (item: Element) => boolean) => findElement(harness.tree, predicate)
const button = (label: string) => find((item) => item.type === IconAction && item.props.label === label)
const press = async (label: string) => { (button(label)!.props.onClick as () => void)(); await flush() }

const hear = async () => { mic.sound!({ at: 44100, pcm: new Int16Array(3 * 8192) }); await flush() }
const singing = async () => { await press('마이크'); await press('재생'); await hear() }
const waitFor = (check: () => void) => vi.waitFor(async () => { await flush(); check() }, 4000)
const hide = async (hidden: boolean) => { page.hidden = hidden; for (const listener of [...visibility]) listener(); await flush() }
const onBack = vi.fn()

beforeEach(async () => {
  vi.clearAllMocks(); phone.speakerDelay.mockResolvedValue({}); phoneDesk.discard(file.projectId); phone.granted = true; phone.listeners.clear(); stored = new Map()
  Object.assign(engine, { currentTime: 0, playing: false }); engine.context.outputLatency = 0
  engine.play.mockImplementation(async (at: number) => { engine.playing = true; engine.currentTime = at })
  engine.pause.mockImplementation(() => { engine.playing = false; return engine.currentTime })
  page = { hidden: false }; visibility = new Set(); standing = false; turned = new Set()
  vi.stubGlobal('document', { get hidden() { return page.hidden }, addEventListener: (type: string, listener: () => void) => { if (type === 'visibilitychange') visibility.add(listener) }, removeEventListener: (_type: string, listener: () => void) => { visibility.delete(listener) } })
  vi.stubGlobal('window', { matchMedia: () => ({ get matches() { return standing }, addEventListener: (_type: string, listener: () => void) => { turned.add(listener) }, removeEventListener: (_type: string, listener: () => void) => { turned.delete(listener) } }), localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) } }, setTimeout, clearTimeout, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} })
  harness = new HookHarness(() => Singing({ file, view: VIEW, micOn: false, onBack }))
  await flush()
})
afterEach(() => { harness.unmount(); vi.unstubAllGlobals() })

describe('폰에서 부르기', () => {
  it("음표가 없는 곡에서도 마이크 설정은 열 수 있다", async () => {
    harness.unmount(); harness = new HookHarness(() => Singing({ file: { ...file, notes: [] }, view: VIEW, micOn: false, onBack })); await flush()
    expect(button("마이크")!.props.disabled).toBe(true); expect(button("마이크 설정")!.props.disabled).toBe(false)
  })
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
  it('다른 앱으로 나가면 출력 지연 재기를 멈추고, 돌아오면 다시 잰다', async () => {
    phone.watchOutputDelay.mockClear(); phone.stopOutputDelay.mockClear()
    await hide(true)
    expect(phone.stopOutputDelay).toHaveBeenCalledOnce()
    await hide(false)
    expect(phone.watchOutputDelay).toHaveBeenCalledOnce()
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

describe('폰을 세워서 부르기', () => {
  const open = async (view: PracticeView) => { harness.unmount(); harness = new HookHarness(() => Singing({ file, view, micOn: false, onBack })); await flush() }
  const monitor = () => find((item) => item.type === Monitor)!.props as unknown as { settings: unknown; playing: boolean }
  const group = (label: string) => find((item) => item.props['aria-label'] === label && item.props.role === 'group')
  const tap = async () => { (find((item) => item.props['aria-label'] === '조작 버튼')!.props.onClick as () => void)(); await flush() }

  it('돌리면 화면 구성만 바뀌고 노래와 녹음은 이어진다', async () => {
    await open(UPRIGHT_VIEW)
    await singing()
    expect(monitor().settings).toBe(UPRIGHT_VIEW.settings)
    engine.close.mockClear(); engine.play.mockClear(); mic.open.mockClear()
    await turn(true)
    expect(monitor()).toMatchObject({ settings: UPRIGHT_VIEW.upright!.settings, playing: true })
    expect(find((item) => item.type === 'section')!.props.style).toEqual({ backgroundColor: '#E9ECF2' })
    await turn(false)
    expect(monitor()).toMatchObject({ settings: UPRIGHT_VIEW.settings, playing: true })
    for (const call of [engine.close, engine.pause, engine.play, mic.open, mic.stop]) expect(call).not.toHaveBeenCalled()
  })
  it('재생 위치를 끄는 도중에 돌리면 끌던 자리에서 이어서 부른다', async () => {
    await open(UPRIGHT_VIEW)
    await press('재생')
    ;(find((item) => item.props['aria-label'] === '재생 위치')!.props.onClick as () => void)(); await flush()
    const seek = find((item) => item.type === SeekBar)!.props as unknown as { onBegin: () => void; onMove: (time: number) => void }
    engine.seek.mockImplementation((time: number) => { engine.currentTime = time })
    seek.onBegin(); seek.onMove(3); await flush()
    expect(engine.playing).toBe(false)
    engine.play.mockClear()
    await turn(true)
    expect(engine.play).toHaveBeenCalledExactlyOnceWith(3)
    expect(monitor().playing).toBe(true)
  })
  it('부르는 동안 버튼을 숨기고, 화면을 누르면 위아래에 보인다', async () => {
    await open(UPRIGHT_VIEW); await turn(true)
    expect(group('곡')).toBeDefined(); expect(group('이동')).toBeDefined()
    await press('재생')
    expect(group('곡')).toBeUndefined(); expect(group('이동')).toBeUndefined(); expect(button('마이크')).toBeUndefined()
    await tap()
    for (const label of ['곡 목록', '싱크', '마이크 설정', '원곡 목소리', '가이드', '마이크', '키 높이기', '키 낮추기', '처음부터', '끝내기', '일시 정지']) expect(button(label), label).toBeDefined()
    await tap()
    expect(group('이동')).toBeUndefined()
  })
  it('점수는 버튼이 없을 때 아래 구석에, 있을 때 버튼 묶음 안에 보인다', async () => {
    await open(UPRIGHT_VIEW); await turn(true); await singing()
    const corner = () => find((item) => item.type === 'p' && String(item.props.className).includes('absolute right-2'))
    const score = (from: Element) => findElement(from, (item) => item.props['aria-label'] === '지금 점수')
    expect(corner()!.props.className).toContain('bottom-2'); expect(score(corner()!)).toBeDefined()
    await tap()
    expect(corner()).toBeUndefined(); expect(score(group('이동')!)).toBeDefined()
  })
  it('세로 화면이 없는 옛 파일은 세워도 가로 구성 그대로다', async () => {
    await open(VIEW); await turn(true)
    expect(monitor().settings).toBe(VIEW.settings)
    expect(group('곡')).toBeUndefined(); expect(button('재생')).toBeDefined()
  })
})

describe('폰에서 녹음하며 부르기', () => {
  it.each([['전체 배경', VIEW, 'top-2', 'right-2'], ['세로 그림', TALL_VIEW, 'bottom-2', 'right-36'], ['가사 판', SHEET_VIEW, 'bottom-2', 'right-36'], ['콜라주', COLLAGE_VIEW, 'bottom-2', 'right-36'], ['띠', STRIP_VIEW, 'bottom-2', 'right-36']] as const)('%s에서 점수 표시와 이동 막대는 비주얼라이저 칸을 피한다', async (_name, view, scorePlace, barEnd) => {
    harness.unmount(); harness = new HookHarness(() => Singing({ file, view, micOn: false, onBack })); await flush()
    await singing(); await press('일시 정지')
    expect(find((item) => item.type === 'p' && findElement(item.props.children as Element, (child) => child.props['aria-label'] === '지금 점수') !== undefined)!.props.className).toContain(scorePlace)
    expect(String(find((item) => item.props['aria-label'] === '이동')!.props.className).split(' ')).toContain(barEnd)
  })
  it('마이크를 끄고 부르면 묻지 않고 나가고, 끝내기는 쓸 수 없다', async () => {
    await press('재생')
    expect(button('끝내기')!.props.disabled).toBe(true)
    await press('곡 목록')
    expect(onBack).toHaveBeenCalledOnce()
  })
  it('내보내지 않은 녹음이 있으면 나가기 전에 한 번 묻는다', async () => {
    const asked = () => find((item) => item.type === PhoneModal)!.props as unknown as { open: boolean; onClose: () => void }
    await singing(); await press('곡 목록')
    expect(onBack).not.toHaveBeenCalled(); expect(asked().open).toBe(true)
    asked().onClose(); await flush()
    expect(onBack).not.toHaveBeenCalled(); expect(phoneDesk.recorded(file.projectId)).toBe(true)
  })
  it('웹뷰가 블루투스 지연을 빠뜨리면 소리 나는 기기가 폰 스피커보다 늦은 만큼 목소리를 앞당겨 담는다', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    phone.speakerDelay.mockResolvedValue({ seconds: 0.05 })
    harness.unmount(); phone.watchOutputDelay.mockClear(); harness = new HookHarness(() => Singing({ file, view: VIEW, micOn: false, onBack })); await flush()
    expect(phone.watchOutputDelay).toHaveBeenCalledTimes(1)
    phone.listeners.get('output')!({ name: '버즈' }); await flush()
    expect(phone.watchOutputDelay).toHaveBeenCalledTimes(2)
    const measured = phone.listeners.get('outputDelay') as unknown as (delay: { seconds: number }) => void
    measured({ seconds: 0.5 }); await flush()
    await singing(); for (let index = 0; index < 30; index += 1) await hear()
    await press('끝내기')
    await waitFor(() => expect(phoneDesk.keptFor(file.projectId)?.takes.at(-1)?.position).toBeCloseTo(1 - 0.45, 6))
    expect(phoneDesk.keptFor(file.projectId)?.takes[0]?.position).toBeCloseTo(1, 6)
  })
  it('끝내면 마이크를 닫고 녹음을 남긴다', async () => {
    await singing(); await press('끝내기')
    await waitFor(() => expect(phoneDesk.keptFor(file.projectId)).toMatchObject({ takes: [{ frames: 8192 }] }))
    expect(mic.stop).toHaveBeenCalled()
  })
  it('끝낸 뒤 지연만큼 소리를 더 받고, 그동안 싱크 창이 열려 있어도 마무리하는 중이라고 보인다', async () => {
    const heard = vi.spyOn(engine, 'heardBetween')
    await singing(); await press('싱크'); await press('끝내기'); heard.mockReturnValue([])
    const status = () => JSON.stringify(find((item) => item.props.role === 'status')?.props.children ?? '')
    expect(status()).toContain('녹음을 마무리하는 중'); expect(button('재생')!.props.disabled).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 1500)); await flush()
    expect(phoneDesk.keptFor(file.projectId)).toBeNull(); expect(mic.stop).not.toHaveBeenCalled(); expect(status()).toContain('녹음을 마무리하는 중')
    mic.sound!({ at: 44100 + 8192, pcm: new Int16Array(3 * 8192) })
    await waitFor(() => expect(phoneDesk.keptFor(file.projectId)).toMatchObject({ frames: 8192 * 2, takes: [{ frames: 8192 }] }))
    heard.mockRestore()
  })
  it('다른 앱으로 나가면 그 자리에서 멈추고, 마지막 소리까지 받은 뒤 마이크를 닫는다', async () => {
    engine.context.outputLatency = 0.5; await singing(); await hide(true)
    await new Promise((resolve) => setTimeout(resolve, 400)); await flush()
    expect(engine.pause).toHaveBeenCalled(); expect(mic.stop).not.toHaveBeenCalled(); expect(engine.context.suspend).not.toHaveBeenCalled()
    await waitFor(() => expect(engine.context.suspend).toHaveBeenCalledOnce())
    expect(mic.stop).toHaveBeenCalled(); expect(phoneDesk.recorded(file.projectId)).toBe(true)
    await hide(false)
    expect(mic.open).toHaveBeenCalledTimes(2); expect(engine.play).toHaveBeenCalledOnce()
  })
  it('부르는 중에 소리 나는 기기가 바뀌면 지연이 달라지므로 멈추고, 마이크가 꺼져 있으면 이어 간다', async () => {
    await press('재생'); phone.listeners.get('output')!({ name: '이어폰' }); await flush()
    expect(engine.pause).not.toHaveBeenCalled()
    await press('마이크'); phone.listeners.get('output')!({ name: '이어폰' }); await flush()
    expect(engine.pause).not.toHaveBeenCalled()
    phone.listeners.get('output')!({ name: '' }); await flush()
    expect(engine.pause).toHaveBeenCalledOnce()
  })
})

it('배경 영상이 짧게 어긋나도 건너뛰지 않고 속도로 맞춘다', async () => {
  const follow = find((item) => item.type === Monitor)!.props.followVideo as (player: object, time: number, playing: boolean) => void
  const video = { currentTime: 10, playbackRate: 1, seeking: false }
  follow(video, 10, true); follow(video, 10.5, true)
  expect(video).toMatchObject({ currentTime: 10 }); expect(video.playbackRate).toBeGreaterThan(1)
})
