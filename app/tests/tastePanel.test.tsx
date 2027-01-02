import { afterEach, beforeEach, expect, it, vi, type MockedObject } from 'vitest'
import { Button, Radio } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, Model, Song, TasteResult } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { findElement, HookHarness, type Element } from './hookHarness'
import { modelOf, snapshot } from './fixtures'

const jobs = vi.hoisted(() => ({ states: new Map<string, JobEventsState>() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/hooks/useJob', async () => {
  const harness = await import('./hookHarness')
  const empty: JobEventsState = { snapshot: null, lastSequence: 0, error: null }
  return {
    useJob: (id: string | null, onUpdate?: (state: JobEventsState) => void) => {
      const state = (id ? jobs.states.get(id) : undefined) ?? empty
      harness.useEffect(() => { onUpdate?.(state) }, [onUpdate, state])
      return state
    }
  }
})
import { TastePanel, type TasteCommands } from '@/features/editor/TastePanel'
import { initialTasteStart, tasteWindow } from '@/features/editor/tasteSegment'
import { SeekBar } from '@/features/editor/SeekBar'
import { IconAction } from '@/features/songs/IconAction'
import { ReasonButton } from '@/components/ReasonButton'

type ParamEvent = { kind: 'set'; time: number; value: number } | { kind: 'target'; time: number; value: number; constant: number }
class FakeAudioParam {
  events: ParamEvent[] = []
  constructor(private readonly clock: { currentTime: number }, private initial = 1) {}
  valueAt(time: number): number {
    let value = this.initial
    const sorted = this.events.filter((event) => event.time <= time).sort((a, b) => a.time - b.time)
    for (const [index, event] of sorted.entries()) {
      if (event.kind === 'set') { value = event.value; continue }
      const end = sorted[index + 1]?.time ?? time
      value = event.value + (value - event.value) * Math.exp(-(end - event.time) / event.constant)
    }
    return value
  }
  get value(): number { return this.valueAt(this.clock.currentTime) }
  set value(next: number) { this.events.push({ kind: 'set', time: this.clock.currentTime, value: next }) }
  setValueAtTime = vi.fn((value: number, time: number) => { this.events.push({ kind: 'set', time, value }) })
  setTargetAtTime = vi.fn((value: number, time: number, constant: number) => { this.events.push({ kind: 'target', time, value, constant }) })
  cancelScheduledValues = vi.fn((time: number) => { this.events = this.events.filter((event) => event.time < time) })
}
class FakeGain { gain: FakeAudioParam; connect = vi.fn(); disconnect = vi.fn(); constructor(clock: { currentTime: number }) { this.gain = new FakeAudioParam(clock) } }
class FakeSource {
  buffer: { duration: number } | null = null; loop = false; loopStart = 0; loopEnd = 0
  onended: (() => void) | null = null
  connect = vi.fn(); disconnect = vi.fn(); stop = vi.fn(); start = vi.fn()
}
class FakeContext {
  static all: FakeContext[] = []
  currentTime = 0; destination = {}; sources: FakeSource[] = []; gains: FakeGain[] = []; closed = false
  constructor(public options?: AudioContextOptions) { FakeContext.all.push(this) }
  createGain() { const node = new FakeGain(this); this.gains.push(node); return node }
  createBufferSource() { const source = new FakeSource(); this.sources.push(source); return source }
  async decodeAudioData(data: ArrayBuffer) { return { duration: 20, tag: new Uint8Array(data)[0] } as unknown as AudioBuffer }
  static hold = false
  static waiting: Array<() => void> = []
  async resume() { if (FakeContext.hold) await new Promise<void>((done) => FakeContext.waiting.push(done)) }
  async close() { this.closed = true }
}

class FakeAudio {
  static all: FakeAudio[] = []
  preload = ''; src = ''; duration = 0; currentTime = 0; paused = true
  onloadedmetadata: (() => void) | null = null; ontimeupdate: (() => void) | null = null
  onplay: (() => void) | null = null; onplaying: (() => void) | null = null; onpause: (() => void) | null = null; onended: (() => void) | null = null; onerror: (() => void) | null = null
  error: { code: number } | null = null
  play = vi.fn(async () => { this.paused = false; this.onplay?.() })
  pause = vi.fn(() => { if (!this.paused) { this.paused = true; this.onpause?.() } })
  constructor() { FakeAudio.all.push(this) }
  removeAttribute() {} load = vi.fn(() => { this.error = null })
}

const model = (id: string, changes: Partial<Model> = {}): Model => (modelOf({ id, arch: 'x', purpose: 'vocal-separation', description: '', details: null, license: '', size: 1_500_000_000, installed: true, supported: true, ...changes }))
const models = [model('htdemucs'), model('melband-roformer'), model('melband-roformer-karaoke', { installed: false }), model('rmvpe', { purpose: 'pitch-extraction' })]
const song = { id: '20261124-abcdef', title: '곡' } as Song
const result = (id: string, modelId: string, start = 30, valid = true, gains = { mr: 1, vocals: 1, mix: 1 }): TasteResult => ({ taste_id: id, model_id: modelId, start, duration: 20, mr_method: 'stems', created_at: '', gains, valid })
let harness: HookHarness | undefined
let api: MockedObject<Api>
let results: TasteResult[]
let props: Partial<Parameters<typeof TastePanel>[0]>
const onBeforePlay = vi.fn()
const bytes = (value: number) => ({ data: Uint8Array.of(value).buffer, gain: 2 })

function element(test: (item: Element) => boolean, tree: ReactNode = harness!.tree): Element {
  const value = findElement(tree, test); if (!value) throw new Error('요소가 없습니다.'); return value
}
const hasLabel = (item: Element, label: string) => item.props['aria-label'] === label || (item.type === IconAction && item.props.label === label)
const labelled = (label: string) => element((item) => hasLabel(item, label))
const named = (name: string) => element((item) => (item.type === Button || item.type === ReasonButton || item.type === IconAction) && (item.props.children === name || hasLabel(item, name)))
const onScreen = (text: string) => findElement(harness!.tree, (item) => item.props.children === text) !== undefined
const radio = (value: string) => element((item) => item.type === Radio.Item && item.props.name === 'taste-listen' && item.props.value === value)
const seek = (label: string) => element((item) => item.type === SeekBar && item.props.label === label)
const generateButton = () => named(`여기서부터 20초 맛보기 생성`)
const settle = async () => { for (let i = 0; i < 6; i += 1) await harness!.flush() }
const click = async (item: Element) => { await (item.props.onClick as () => unknown)(); await settle() }
const status = () => findElement(harness!.tree, (item) => item.props['data-taste-status'] === true)?.props.children
const statusRegion = () => findElement(harness!.tree, (item) => item.props.role === 'status')
const range = () => findElement(harness!.tree, (item) => item.props['data-taste-range'] === true)?.props.children
const audio = () => FakeAudio.all.at(-1)!
const bar = () => element((item) => item.props['data-taste-window'] === true).props.style as { left: string; width: string }
async function moveSource(time: number) {
  const bar = seek('원곡 재생 위치')
  ;(bar.props.onBegin as () => void)(); (bar.props.onMove as (time: number) => void)(time); await settle()
  ;(seek('원곡 재생 위치').props.onEnd as (time: number) => void)(time); await settle()
}

const commands: { current: TasteCommands | null } = { current: null }
async function chooseModel(id: string) {
  props = { ...props, selectedModel: id }; commands.current!.selectModel(id); harness!.rerender(); await settle()
}
async function mount(changes: Partial<Parameters<typeof TastePanel>[0]> = {}) {
  props = { api, song, models, selectedModel: 'htdemucs', position: 30, duration: 300, onBeforePlay, ref: commands, ...changes }
  harness = new HookHarness(() => TastePanel(props as Parameters<typeof TastePanel>[0]))
  await settle()
}
function setJob(id: string, changes: Parameters<typeof snapshot>[0]) {
  jobs.states.set(id, { snapshot: snapshot({ id, kind: 'taste', ...changes }), lastSequence: 1, error: null })
  harness!.rerender()
}

beforeEach(() => {
  FakeContext.all = []; FakeContext.hold = false; FakeContext.waiting = []; FakeAudio.all = []; jobs.states.clear(); results = []
  onBeforePlay.mockClear()
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('Audio', FakeAudio)
  api = {
    listTastes: vi.fn(async () => ({ items: results, mr_method: 'stems' })),
    startTaste: vi.fn(),
    cancelJob: vi.fn(async () => ({ ok: true })),
    tasteTrack: vi.fn(async (_id: string, tasteId: string, kind: string) => bytes(tasteId.length + (kind === 'vocals' ? 100 : 0))),
    tasteSource: vi.fn(async () => bytes(7)),
    audioUrl: vi.fn(() => 'http://x/mix')
  } as unknown as MockedObject<Api>
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

const tag = (source: FakeSource | undefined) => (source?.buffer as unknown as { tag: number } | null)?.tag
const playingSource = (context: FakeContext) => context.sources.filter((item) => item.start.mock.calls.length && !item.stop.mock.calls.length).at(-1)

it('시작 위치 기본값은 재생 위치, 없으면 곡 길이의 1/3, 모르면 0이고 20초가 곡 안에 들어가게 내린다', async () => {
  expect(initialTasteStart(12.345, 300)).toBe(12); expect(initialTasteStart(60.81, 300)).toBe(60)
  expect(initialTasteStart(0, 90)).toBe(30); expect(initialTasteStart(0, 100)).toBe(33); expect(initialTasteStart(0, 0)).toBe(0)
  expect(initialTasteStart(297.4, 300)).toBe(280); expect(initialTasteStart(5, 15)).toBe(0); expect(initialTasteStart(100.9, 0)).toBe(100)
  await mount({ position: 0, duration: 90 })
  expect(seek('원곡 재생 위치').props.position).toBe(30)
  harness!.unmount(); await mount({ position: 75.5 })
  expect(seek('원곡 재생 위치').props.position).toBe(75)
})

it('접지 않고 열자마자 원곡을 붙이고 결과 목록을 받는다', async () => {
  await mount()
  expect(api.listTastes).toHaveBeenCalledWith(song.id)
  expect(api.audioUrl).toHaveBeenCalledWith(song.id, 'mix')
  expect(audio().src).toBe('http://x/mix')
  expect(findElement(harness!.tree, (item) => item.type === 'details')).toBeUndefined()
})

it('곡이 바뀐 뒤 늦게 온 이전 곡의 목록 응답은 버린다', async () => {
  let fail!: (reason: Error) => void
  api.listTastes.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject }))
  await mount()
  props = { ...props, song: { ...song, id: '20261124-other' } }; harness!.rerender(); await settle()
  expect(api.listTastes).toHaveBeenLastCalledWith('20261124-other')
  fail(new Error('늦은 실패')); await settle()
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert')).toBeUndefined()
})

it('20초 바는 진행 바 비율로 재생 위치에서 시작하고 곡 끝에서 넘치지 않는다', async () => {
  const near = (value: { left: number; width: number } | null, left: number, width: number) => { expect(value!.left).toBeCloseTo(left, 9); expect(value!.width).toBeCloseTo(width, 9) }
  near(tasteWindow(30, 300), 10, 20 / 3)
  near(tasteWindow(290, 300), 290 / 3, 10 / 3)
  near(tasteWindow(300, 300), 100, 0)
  near(tasteWindow(10, 15), 200 / 3, 100 / 3)
  expect(tasteWindow(30, 0)).toBeNull()
  await mount()
  expect(bar()).toEqual({ left: '10%', width: `${20 / 3}%` })
  await moveSource(290.6)
  expect(bar()).toEqual({ left: `${290 / 3}%`, width: `${10 / 3}%` })
  expect(audio().currentTime).toBe(290.6)
  harness!.unmount(); await mount({ duration: 0 })
  expect(findElement(harness!.tree, (item) => item.props['data-taste-window'] === true)).toBeUndefined()
})

it('원곡 플레이어는 재생 위치에서 재생·일시정지하고 재생 중 탐색하면 이어 재생한다', async () => {
  await mount()
  await click(named('원곡 재생'))
  expect(onBeforePlay).toHaveBeenCalled()
  expect(audio().currentTime).toBe(30); expect(audio().play).toHaveBeenCalledOnce()
  expect(labelled('원곡 일시정지')).toBeDefined()
  audio().currentTime = 41.2; audio().ontimeupdate?.(); await settle()
  expect(seek('원곡 재생 위치').props.position).toBe(41.2)
  expect(bar().left).toBe(`${41 / 3}%`)
  await moveSource(120)
  expect(audio().currentTime).toBe(120); expect(audio().play).toHaveBeenCalledTimes(2)
  await click(named('원곡 일시정지'))
  expect(audio().pause).toHaveBeenCalled(); expect(labelled('원곡 재생')).toBeDefined()
})

it('결과 플레이어는 처음에 꺼져 있고 [생성]이 끝나면 켜진다', async () => {
  results = [result('old', 'htdemucs', 90)]
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-a' })
  await mount()
  expect(named('맛보기 결과 재생').props).toMatchObject({ disabled: true, reason: '먼저 [생성]을 눌러 주세요.' })
  expect(onScreen('먼저 [생성]을 눌러 주세요.')).toBe(false)
  expect(seek('맛보기 결과 재생 위치').props.disabled).toBe(true)
  expect(radio('mr').props.disabled).toBe(true)
  await click(generateButton())
  expect(onBeforePlay).toHaveBeenCalled()
  expect(api.startTaste).toHaveBeenLastCalledWith(song.id, 'htdemucs', 30)
  setJob('job-a', { status: 'running', stage: 'separate', progress: 0.42 }); await settle()
  expect(status()).toBe('진행 중')
  const progress = element((item) => item.props['data-taste-progress'] === true).props
  expect(progress.children).toBe('42%'); expect(progress['aria-hidden']).toBeUndefined()
  expect(findElement(statusRegion()!.props.children as ReactNode, (item) => item.props['data-taste-progress'] === true)).toBeUndefined()
  expect(named('맛보기 결과 재생').props).toMatchObject({ disabled: true, reason: null })
  results = [result('a1', 'htdemucs')]
  setJob('job-a', { status: 'done', result: { ...result('a1', 'a'), song_id: 'song' } }); await settle()
  expect(status()).toBe('완료')
  expect(named('맛보기 결과 재생').props).toMatchObject({ disabled: false, reason: null })
  expect(seek('맛보기 결과 재생 위치').props.disabled).toBe(false)
  expect(seek('맛보기 결과 재생 위치').props.duration).toBe(20)
  expect(radio('mr').props.checked).toBe(true)
  await click(named('맛보기 결과 재생'))
  expect(api.tasteTrack).toHaveBeenLastCalledWith(song.id, 'a1', 'mr')
  expect(FakeContext.all[0].options).toEqual({ sampleRate: 44100 })
  expect(FakeContext.all[0].sources.at(-1)?.start).toHaveBeenCalledWith(0.02, 0)
})

it('같은 구간·모델의 저장된 결과는 [생성]으로 바로 다시 쓴다', async () => {
  results = [result('a1', 'htdemucs')]
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null })
  await mount()
  expect(named('맛보기 결과 재생').props.disabled).toBe(true)
  await click(generateButton())
  expect(named('맛보기 결과 재생').props.disabled).toBe(false)
  expect(status()).toBe('완료')
})

it('[생성]은 위에서 고른 모델과 원곡 재생 위치로 만들고, 모델을 바꾸면 그 모델의 결과만 가리킨다', async () => {
  api.startTaste.mockImplementation(async (_id: string, modelId: string, at: number) => ({ taste_id: `${modelId}-${at}`, job_id: null }))
  await mount({ selectedModel: 'melband-roformer' })
  await moveSource(61.7)
  results = [result('melband-roformer-61', 'melband-roformer', 61)]
  await click(generateButton())
  expect(api.startTaste).toHaveBeenLastCalledWith(song.id, 'melband-roformer', 61)
  expect(named('맛보기 결과 재생').props.disabled).toBe(false)
  await chooseModel('htdemucs')
  expect(named('맛보기 결과 재생').props).toMatchObject({ disabled: true, reason: '이 구간을 지금 고른 모델로 만든 결과가 없어요.' })
  expect(onScreen('이 구간을 지금 고른 모델로 만든 결과가 없어요.')).toBe(false)
  await chooseModel('melband-roformer')
  expect(named('맛보기 결과 재생').props.disabled).toBe(false)
})

it('설치하지 않은 모델이면 [생성]을 끈다', async () => {
  await mount({ selectedModel: 'melband-roformer-karaoke' })
  expect(generateButton().props.disabled).toBe(true)
})

it('곡 끝에서 5초 안쪽이면 [생성]을 끄고 이유를 버튼에 달며, 범위 줄은 자리를 지킨 채 비운다', async () => {
  const reason = '곡 끝에서 5초 이상 앞에서 시작해 주세요.'
  const rangeLine = () => element((item) => item.type === 'p' && typeof item.props.className === 'string' && item.props.className.includes('min-h-4'))
  await mount()
  expect(generateButton().props).toMatchObject({ disabled: false, reason: null })
  expect(rangeLine().props.children).toBe('여기서부터 20초: 0:30.00 ~ 0:50.00')
  await moveSource(297)
  expect(generateButton().props).toMatchObject({ disabled: true, reason })
  expect(onScreen(reason)).toBe(false)
  expect(rangeLine().props.children).toBeNull()
})

it('결과를 틀면 원곡이 멈추고, 원곡을 틀면 결과가 멈춘다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null }); results = [result('a1', 'htdemucs')]
  await mount()
  await click(generateButton())
  await click(named('원곡 재생'))
  await click(named('맛보기 결과 재생'))
  expect(audio().pause).toHaveBeenCalled(); expect(labelled('원곡 재생')).toBeDefined()
  const context = FakeContext.all[0]
  expect(tag(playingSource(context))).toBe(2)
  await click(named('원곡 재생'))
  expect(playingSource(context)).toBeUndefined()
  expect(labelled('맛보기 결과 재생')).toBeDefined()
})

it('결과 플레이어는 탐색 위치에서 이어 재생하고 MR/보컬을 바꿔도 같은 위치다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null }); results = [result('a1', 'htdemucs')]
  await mount()
  await click(generateButton())
  await click(named('맛보기 결과 재생'))
  const context = FakeContext.all[0]
  const resultSeek = seek('맛보기 결과 재생 위치')
  ;(resultSeek.props.onBegin as () => void)(); await settle()
  expect(playingSource(context)).toBeUndefined()
  ;(seek('맛보기 결과 재생 위치').props.onMove as (time: number) => void)(5); await settle()
  expect(seek('맛보기 결과 재생 위치').props.position).toBe(5)
  ;(seek('맛보기 결과 재생 위치').props.onEnd as (time: number) => void)(5); await settle()
  expect(playingSource(context)!.start.mock.calls[0][1]).toBeCloseTo(5, 5)
  context.currentTime = 7.04
  await (radio('vocals').props.onChange as () => Promise<void>)(); await settle()
  expect(api.tasteTrack).toHaveBeenLastCalledWith(song.id, 'a1', 'vocals')
  expect(tag(playingSource(context))).toBe(102)
  await click(named('맛보기 결과 일시정지'))
  ;(seek('맛보기 결과 재생 위치').props.onBegin as () => void)(); (seek('맛보기 결과 재생 위치').props.onEnd as (time: number) => void)(12); await settle()
  expect(playingSource(context)).toBeUndefined()
  await click(named('맛보기 결과 재생'))
  expect(playingSource(context)!.start.mock.calls[0][1]).toBeCloseTo(12, 5)
})

it('실패하면 메시지를 보이고 [생성]으로 다시 시도하며, 취소하면 작업을 취소한다', async () => {
  api.startTaste.mockRejectedValueOnce(new Error('x')).mockResolvedValue({ taste_id: 'a1', job_id: 'job-b' })
  await mount()
  await click(generateButton())
  expect(status()).toBe('실패')
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '맛보기를 시작하지 못했습니다.')).toBeDefined()
  await click(generateButton())
  expect(api.startTaste).toHaveBeenCalledTimes(2)
  expect(status()).toBe('진행 중')
  await click(named('맛보기 취소'))
  expect(api.cancelJob).toHaveBeenCalledWith('job-b')
  setJob('job-b', { status: 'cancelled' }); await settle()
  expect(status()).toBe('취소됨')
  expect(findElement(harness!.tree, (item) => item.props.children === '맛보기 취소')).toBeUndefined()
})

it('작업 실패 메시지를 보여 준다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-c' })
  await mount(); await click(generateButton())
  setJob('job-c', { status: 'failed', error: '실패: 모델 오류' }); await settle()
  expect(status()).toBe('실패')
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '실패: 모델 오류')).toBeDefined()
})

it('요청 응답 전에 취소하면 응답으로 받은 작업을 바로 취소한다', async () => {
  let resolve!: (value: { taste_id: string; job_id: string }) => void
  api.startTaste.mockImplementation(() => new Promise((done) => { resolve = done }))
  await mount()
  await click(generateButton())
  await click(named('맛보기 취소'))
  expect(api.cancelJob).not.toHaveBeenCalled()
  resolve({ taste_id: 'a1', job_id: 'job-late' }); await settle()
  expect(api.cancelJob).toHaveBeenCalledWith('job-late')
})

it('곡을 처리하는 동안에는 이유를 달고 [생성]을 끄지만, 이미 만든 맛보기는 들을 수 있다', async () => {
  results = [result('a1', 'htdemucs')]; api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null })
  await mount(); await click(generateButton())
  props = { ...props, generateLock: '처리 중' }; harness!.rerender(); await settle()
  expect(generateButton().props).toMatchObject({ disabled: true, reason: '처리 중' })
  await click(generateButton()); expect(api.startTaste).toHaveBeenCalledOnce()
  await click(named('맛보기 결과 재생')); expect(FakeContext.all[0].sources.at(-1)!.start).toHaveBeenCalled()
})

it('밖에서 취소하면 도는 맛보기를 취소하고, 응답 전이었다면 거절돼도 실패가 아니라 취소로 보인다', async () => {
  api.startTaste.mockResolvedValueOnce({ taste_id: 'a1', job_id: 'job-1' })
  await mount(); await click(generateButton())
  commands.current!.cancel(); await settle()
  expect(api.cancelJob).toHaveBeenCalledWith('job-1')
  harness!.unmount()
  let reject!: (reason: Error) => void
  api.startTaste.mockImplementationOnce(() => new Promise((_done, fail) => { reject = fail }))
  await mount(); await click(generateButton())
  commands.current!.cancel(); await settle()
  reject(new Error('곡을 처리하고 있습니다.')); await settle()
  expect(onScreen('곡을 처리하고 있습니다.')).toBe(false)
  expect(api.cancelJob).toHaveBeenCalledOnce()
})

it('게시 직후 취소로 끝나도 결과가 저장돼 있으면 완료로 보이고 결과를 들을 수 있다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-x' })
  await mount()
  await click(generateButton())
  results = [result('a1', 'htdemucs')]
  setJob('job-x', { status: 'cancelled' }); await settle()
  expect(status()).toBe('완료')
  expect(named('맛보기 결과 재생').props.disabled).toBe(false)
})

it('다른 구간에서 [생성]하면 결과 플레이어가 멈추고 그 구간을 가리킨다', async () => {
  api.startTaste.mockImplementation(async (_id: string, modelId: string, at: number) => ({ taste_id: `${modelId}-${at}`, job_id: `job-${at}` }))
  results = []
  await mount()
  await click(generateButton())
  results = [result('htdemucs-30', 'htdemucs')]
  setJob('job-30', { status: 'done', result: { ...result('htdemucs-30', 'htdemucs'), song_id: 'song' } }); await settle()
  await click(named('맛보기 결과 재생'))
  const context = FakeContext.all[0]
  expect(playingSource(context)).toBeDefined()
  await moveSource(40)
  await click(generateButton())
  expect(api.startTaste).toHaveBeenLastCalledWith(song.id, 'htdemucs', 40)
  expect(playingSource(context)).toBeUndefined()
  expect(named('맛보기 결과 재생').props.disabled).toBe(true)
  expect(status()).toBe('진행 중')
})

it('만들기를 누르거나 설정 단계를 벗어나면 두 플레이어를 모두 멈춘다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null }); results = [result('a1', 'htdemucs')]
  await mount()
  await click(generateButton())
  await click(named('맛보기 결과 재생'))
  commands.current!.stop(); await settle()
  expect(FakeContext.all[0].sources.at(-1)!.stop).toHaveBeenCalled()
  expect(labelled('맛보기 결과 재생')).toBeDefined()
  harness!.unmount(); await mount()
  await click(named('원곡 재생'))
  commands.current!.stop(); await settle()
  expect(audio().paused).toBe(true)
})

it('음원을 받는 중 설정 단계를 벗어나면 응답 뒤에도 재생을 시작하지 않는다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null }); results = [result('a1', 'htdemucs')]
  let resolve!: (value: { data: ArrayBuffer; gain: number }) => void
  api.tasteTrack.mockImplementation(() => new Promise((done) => { resolve = done }))
  await mount()
  await click(generateButton())
  void (named('맛보기 결과 재생').props.onClick as () => void)(); await settle()
  commands.current!.stop(); await settle()
  resolve(bytes(2)); await settle()
  expect(FakeContext.all[0].sources.filter((item) => item.start.mock.calls.length && !item.stop.mock.calls.length)).toHaveLength(0)
  expect(findElement(harness!.tree, (item) => hasLabel(item, '맛보기 결과 일시정지'))).toBeUndefined()
})

it('재생을 시작하지 못하면 오류를 보이고 멈춘 상태로 돌아간다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null }); results = [result('a1', 'htdemucs')]
  vi.stubGlobal('AudioContext', class extends FakeContext { async resume() { throw new Error('오디오 장치를 열 수 없습니다.') } })
  await mount()
  await click(generateButton())
  await click(named('맛보기 결과 재생'))
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '맛보기를 재생하지 못했습니다.')).toBeDefined()
  expect(labelled('맛보기 결과 재생')).toBeDefined()
})

it('원곡을 틀지 못하면 오류를 보인다', async () => {
  await mount()
  audio().play.mockRejectedValueOnce(new Error('x'))
  await click(named('원곡 재생'))
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '원곡을 재생하지 못했습니다.')).toBeDefined()
})

it('재생 위치가 있고 곡 길이를 메타데이터로 알게 되면 기본값에도 길이−20 상한을 적용하고, 사용자가 옮긴 위치는 그대로 둔다', async () => {
  await mount({ position: 95.4, duration: 0 })
  expect(seek('원곡 재생 위치').props.position).toBe(95)
  audio().duration = 100; audio().onloadedmetadata?.(); await settle()
  expect(seek('원곡 재생 위치').props.position).toBe(80)
  expect(seek('원곡 재생 위치').props.duration).toBe(100)
  harness!.unmount()
  await mount({ position: 95.4, duration: 0 })
  await moveSource(50)
  audio().duration = 100; audio().onloadedmetadata?.(); await settle()
  expect(seek('원곡 재생 위치').props.position).toBe(50)
})

it('상태 영역(role=status)은 처음부터 있고 내용만 바뀐다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-s' })
  await mount()
  const row = () => element((item) => item.props['data-taste-status-row'] === true)
  expect(statusRegion()).toBeDefined(); expect(status()).toBeUndefined()
  expect(row().props.className).toContain(' m-0')
  await click(generateButton())
  expect(statusRegion()).toBeDefined(); expect(status()).toBe('진행 중')
  expect(row().props.className).not.toContain(' m-0')
})

it('결과 플레이어에 결과 구간을 보이고, [생성] 뒤 원곡을 옮겨도 그대로다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null }); results = [result('a1', 'htdemucs', 62)]
  await mount()
  expect(range()).toBeUndefined()
  await moveSource(62.4)
  await click(generateButton())
  expect(range()).toBe('1:02.00부터 20초')
  await moveSource(150)
  expect(range()).toBe('1:02.00부터 20초')
  harness!.unmount(); api.startTaste.mockResolvedValue({ taste_id: 'b1', job_id: null })
  await mount({ position: 0, duration: 100 })
  await moveSource(88)
  await click(generateButton())
  expect(range()).toBe('1:28.00부터 12초')
})

it('원곡을 읽지 못하고 곡 길이도 모르면 [생성]을 끄고 안내한다(길이를 알면 그대로 둔다)', async () => {
  await mount({ duration: 0 })
  expect(generateButton().props.disabled).toBe(false)
  audio().onerror?.(); await settle()
  expect(generateButton().props.disabled).toBe(true)
  const startNote = element((item) => item.props.children === '원곡을 읽지 못해 맛보기 시작 위치를 정할 수 없어요.')
  expect(named('원곡 재생').props.disabled).toBe(true)
  expect(named('원곡 재생').props['aria-describedby']).toBe(startNote.props.id)
  harness!.unmount(); await mount()
  expect(named('원곡 재생').props.disabled).toBe(false)
  audio().onerror?.(); await settle()
  expect(generateButton().props.disabled).toBe(false)
  expect(named('원곡 재생').props.disabled).toBe(true)
  const note = element((item) => item.props.children === '원곡을 읽지 못해 위 원곡 플레이어로는 들을 수 없어요. 맛보기 생성은 할 수 있어요.')
  expect(named('원곡 재생').props['aria-describedby']).toBe(note.props.id); expect(note.props.id).toBeTruthy()
  audio().duration = 300; audio().onloadedmetadata?.(); await settle()
  expect(named('원곡 재생').props.disabled).toBe(false); expect(named('원곡 재생').props['aria-describedby']).toBeUndefined()
  expect(findElement(harness!.tree, (item) => item.props.id === note.props.id)).toBeUndefined()
})

it('메타데이터를 읽은 뒤의 원곡 오류는 ▶를 끄지 않고, 다시 누르면 새로 읽어 재생한다', async () => {
  await mount()
  audio().duration = 300; audio().onloadedmetadata?.(); await settle()
  await click(named('원곡 재생'))
  expect(named('원곡 일시정지')).toBeDefined()
  // 외부 제약: Chromium은 재생 중 연결이 깨지면 pause 이벤트 없이 paused=false인 채 error(code 2)만 낸다.
  audio().error = { code: 2 }; audio().onerror?.(); await settle()
  expect(audio().pause).not.toHaveBeenCalled()
  expect(named('원곡 재생').props.disabled).toBe(false)
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '원곡을 재생하지 못했습니다.')).toBeDefined()
  audio().load.mockClear(); audio().play.mockClear()
  await click(named('원곡 재생'))
  expect(audio().load).toHaveBeenCalledOnce(); expect(audio().play).toHaveBeenCalledOnce()
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '원곡을 재생하지 못했습니다.')).toBeUndefined()
  audio().pause(); await settle(); audio().load.mockClear()
  await click(named('원곡 재생')); expect(audio().load).not.toHaveBeenCalled()
})

it('메타데이터를 읽은 뒤 재생하지 않거나 멈춘 상태에서 난 원곡 오류는 경고하지 않는다', async () => {
  const failure = () => findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '원곡을 재생하지 못했습니다.')
  await mount()
  audio().duration = 300; audio().onloadedmetadata?.(); await settle()
  audio().error = { code: 2 }; audio().onerror?.(); await settle()
  expect(failure()).toBeUndefined()
  expect(named('원곡 재생').props.disabled).toBe(false)
  await click(named('원곡 재생'))
  await click(named('원곡 일시정지'))
  audio().error = { code: 2 }; audio().onerror?.(); await settle()
  expect(failure()).toBeUndefined()
  await click(named('원곡 재생'))
  audio().error = { code: 2 }; audio().onerror?.(); await settle()
  expect(failure()).toBeDefined()
})

it('▶를 눌러 재생을 요청한 직후 아직 멈춘 상태(paused=true)에서 난 원곡 오류도 경고한다', async () => {
  const failure = () => findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '원곡을 재생하지 못했습니다.')
  await mount()
  audio().duration = 300; audio().onloadedmetadata?.(); await settle()
  audio().play.mockImplementationOnce(() => new Promise<void>(() => {}))
  await click(named('원곡 재생'))
  expect(audio().paused).toBe(true)
  audio().error = { code: 2 }; audio().onerror?.(); await settle()
  expect(failure()).toBeDefined()
  expect(named('원곡 재생').props.disabled).toBe(false)
})

it('결과 플레이어에서 원곡을 같은 구간·같은 위치·같은 감쇠로 비교한다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null }); results = [result('a1', 'htdemucs', 30, true, { mr: 1.2, vocals: 3, mix: 1.5 })]
  api.tasteTrack.mockImplementation(async (_id: string, tasteId: string, kind: string) => ({ data: Uint8Array.of(tasteId.length + (kind === 'vocals' ? 100 : 0)).buffer, gain: kind === 'vocals' ? 3 : 1.2 }))
  api.tasteSource.mockImplementation(async () => ({ data: Uint8Array.of(7).buffer, gain: 1.5 }))
  await mount()
  expect(radio('source').props.disabled).toBe(true)
  await click(generateButton())
  expect(radio('source').props.disabled).toBe(false)
  await click(named('맛보기 결과 재생'))
  const context = FakeContext.all[0]
  const master = context.gains[0]
  expect(master.gain.value).toBeCloseTo(1 / 3)
  context.currentTime = 6.02
  await (radio('source').props.onChange as () => Promise<void>)(); await settle()
  expect(api.tasteSource).toHaveBeenCalledWith(song.id, 30)
  expect(tag(playingSource(context))).toBe(7)
  expect(playingSource(context)!.start.mock.calls[0][1]).toBeCloseTo(6, 5)
  expect(master.gain.value).toBeCloseTo(1 / 3)
  expect(radio('source').props.checked).toBe(true); expect(radio('mr').props.checked).toBe(false)
})

it('반복 토글은 소스를 다시 시작하지 않고 loop만 바꾸며, 결과가 없으면 꺼져 있다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null }); results = [result('a1', 'htdemucs')]
  await mount()
  expect(labelled('맛보기 반복').props.disabled).toBe(true)
  await click(generateButton())
  await click(named('맛보기 결과 재생'))
  const context = FakeContext.all[0]
  const before = context.sources.length
  await click(labelled('맛보기 반복'))
  expect(context.sources.length).toBe(before)
  expect(playingSource(context)!.loop).toBe(true)
  expect(labelled('맛보기 반복').props['aria-pressed']).toBe(true)
  await click(labelled('맛보기 반복'))
  expect(playingSource(context)!.loop).toBe(false)
  expect(labelled('맛보기 반복').props['aria-pressed']).toBe(false)
})

it('결과 플레이어에서 원곡을 듣다가 이 구간 결과가 없는 모델로 바꾸면 원곡도 멈춘다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: null }); results = [result('a1', 'htdemucs')]
  await mount()
  await click(generateButton())
  await click(named('맛보기 결과 재생'))
  await (radio('source').props.onChange as () => Promise<void>)(); await settle()
  const context = FakeContext.all[0]
  expect(tag(playingSource(context))).toBe(7)
  await chooseModel('melband-roformer')
  expect(playingSource(context)).toBeUndefined()
  expect(labelled('맛보기 결과 재생').props.disabled).toBe(true)
})
