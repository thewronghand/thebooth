import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Button, Checkbox, Radio } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, Model, Song, TasteResult } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { findElement, HookHarness, type Element } from './hookHarness'
import { snapshot } from './fixtures'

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
import { initialTasteStart, TastePanel } from '@/features/editor/TastePanel'

type ParamEvent = { kind: 'set'; time: number; value: number } | { kind: 'target'; time: number; value: number; constant: number }
/** Web Audio AudioParam처럼 예약된 이벤트를 시각별로 계산한다(setValueAtTime·setTargetAtTime·cancelScheduledValues). */
class FakeParam {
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
class FakeGain { gain: FakeParam; connect = vi.fn(); disconnect = vi.fn(); constructor(clock: { currentTime: number }) { this.gain = new FakeParam(clock) } }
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

const model = (id: string, changes: Partial<Model> = {}): Model => ({ id, arch: 'x', purpose: 'vocal-separation', description: '', license: '', size: 1_500_000_000, installed: true, supported: true, ...changes })
const models = [model('htdemucs'), model('melband-roformer'), model('melband-roformer-karaoke', { installed: false }), model('other', { supported: false }), model('rmvpe', { purpose: 'pitch-extraction' })]
const song = { id: '20261124-abcdef', title: '곡' } as Song
const result = (id: string, modelId: string, start = 30, valid = true, gains = { mr: 1, vocals: 1, mix: 1 }): TasteResult => ({ taste_id: id, model_id: modelId, start, duration: 20, mr_method: 'stems', created_at: '', gains, valid })
let harness: HookHarness | undefined
let api: Api & Record<string, ReturnType<typeof vi.fn>>
let results: TasteResult[]
let props: Partial<Parameters<typeof TastePanel>[0]>
const onBeforePlay = vi.fn()
const onModelsChanged = vi.fn(async () => true)
const bytes = (value: number) => ({ data: Uint8Array.of(value).buffer, gain: 2 })

function element(test: (item: Element) => boolean, tree: ReactNode = harness!.tree): Element {
  const value = findElement(tree, test); if (!value) throw new Error('요소가 없습니다.'); return value
}
const labelled = (label: string) => element((item) => item.props['aria-label'] === label)
const named = (name: string) => element((item) => item.type === Button && (item.props.children === name || item.props['aria-label'] === name))
const radio = (name: string, value: string) => element((item) => item.type === Radio.Item && item.props.name === name && item.props.value === value)
const checkbox = (id: string) => element((item) => item.type === Checkbox.Line && item.props['aria-label'] === `${id} 맛보기`)
const settle = async () => { for (let i = 0; i < 6; i += 1) await harness!.flush() }
const click = async (item: Element) => { await (item.props.onClick as () => unknown)(); await settle() }
const pick = async (item: Element) => { await (item.props.onChange as () => unknown)(); await settle() }
const status = (id: string) => labelled(`${id} 맛보기 상태`).props.children

async function mount(changes: Partial<Parameters<typeof TastePanel>[0]> = {}) {
  props = { api, song, models, selectedModel: 'htdemucs', position: 30, duration: 300, active: true, stopToken: 0, onBeforePlay, onModelsChanged, ...changes }
  harness = new HookHarness(() => TastePanel(props as Parameters<typeof TastePanel>[0]))
  await harness.flush()
  ;(harness.tree as Element).props.onToggle({ currentTarget: { open: true } })
  await harness.flush(); await harness.flush()
}
function setJob(id: string, changes: Parameters<typeof snapshot>[0]) {
  jobs.states.set(id, { snapshot: snapshot({ id, kind: 'taste', ...changes }), lastSequence: 1, error: null })
  harness!.rerender()
}

beforeEach(() => {
  FakeContext.all = []; FakeContext.hold = false; FakeContext.waiting = []; jobs.states.clear(); results = []
  onBeforePlay.mockClear(); onModelsChanged.mockClear()
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('window', { setInterval, clearInterval, setTimeout, clearTimeout })
  api = {
    listTastes: vi.fn(async () => ({ items: results, mr_method: 'stems' })),
    startTaste: vi.fn(),
    cancelJob: vi.fn(async () => ({ ok: true })),
    pullModel: vi.fn(async () => ({ job_id: 'pull-1' })),
    tasteTrack: vi.fn(async (_id: string, tasteId: string, kind: string) => bytes(tasteId.length + (kind === 'vocals' ? 100 : 0))),
    tasteSource: vi.fn(async () => bytes(7)),
    audioUrl: vi.fn(() => 'http://x')
  } as unknown as Api & Record<string, ReturnType<typeof vi.fn>>
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

it('시작 위치 기본값은 재생 위치, 없으면 곡 길이의 1/3, 모르면 0이고 초 단위로 내린다', async () => {
  expect(initialTasteStart(12.345, 300)).toBe(12); expect(initialTasteStart(60.81, 300)).toBe(60); expect(initialTasteStart(60.83, 300)).toBe(60)
  expect(initialTasteStart(0, 90)).toBe(30); expect(initialTasteStart(0, 100)).toBe(33)
  expect(initialTasteStart(0, 0)).toBe(0)
  await mount({ position: 0, duration: 90 })
  expect(labelled('맛보기 시작 위치').props.value).toBe('0:30.00')
  harness!.unmount(); await mount({ position: 75.5 })
  expect(labelled('맛보기 시작 위치').props.value).toBe('1:15.00')
  harness!.unmount(); await mount({ position: 0, duration: 0 })
  expect(labelled('맛보기 시작 위치').props.value).toBe('0:00.00')
})

it('접혀 있으면 결과 목록을 요청하지 않는다', async () => {
  harness = new HookHarness(() => TastePanel({ api, song, models, selectedModel: 'htdemucs', position: 0, duration: 0, active: true, stopToken: 0, onBeforePlay, onModelsChanged }))
  await harness.flush()
  expect(api.listTastes).not.toHaveBeenCalled()
})

it('기본 체크는 고른 모델 하나이고 미설치 모델은 크기와 받기, 지원 안 되는 모델은 꺼진다', async () => {
  await mount()
  expect(checkbox('htdemucs').props.checked).toBe(true)
  expect(checkbox('melband-roformer').props.checked).toBe(false)
  expect(checkbox('melband-roformer-karaoke').props.disabled).toBe(true)
  expect(checkbox('other').props.disabled).toBe(true)
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === 'rmvpe 맛보기')).toBeUndefined()
  expect(findElement(harness!.tree, (item) => item.props.children === '이 컴퓨터에서 지원하지 않아 맛볼 수 없습니다.')).toBeDefined()
  expect(findElement(harness!.tree, (item) => Array.isArray(item.props.children) && item.props.children.join('') === '미설치 · 1.5GB')).toBeDefined()
  await click(named('melband-roformer-karaoke 받기'))
  expect(api.pullModel).toHaveBeenCalledWith('melband-roformer-karaoke')
  jobs.states.set('pull-1', { snapshot: snapshot({ id: 'pull-1', kind: 'pull', status: 'running', stage: 'download', progress: 0.4 }), lastSequence: 1, error: null })
  harness!.rerender(); await harness!.flush()
  expect(findElement(harness!.tree, (item) => item.props.role === 'status' && item.props.children === '받는 중 40%')).toBeDefined()
  jobs.states.set('pull-1', { snapshot: snapshot({ id: 'pull-1', kind: 'pull', status: 'done' }), lastSequence: 2, error: null })
  harness!.rerender(); await harness!.flush(); await harness!.flush()
  expect(onModelsChanged).toHaveBeenCalledOnce()
})

it('체크한 모델을 차례로 제출하고 저장된 결과는 다시 쓴다', async () => {
  api.startTaste.mockImplementation(async (_id: string, modelId: string) => modelId === 'htdemucs' ? { taste_id: 'a1', job_id: 'job-a' } : { taste_id: 'b1', job_id: null })
  await mount()
  ;(checkbox('melband-roformer').props.onChange as (event: object) => void)({ target: { checked: true } }); await harness!.flush()
  expect(checkbox('melband-roformer').props.checked).toBe(true)
  await click(named('맛보기'))
  expect(onBeforePlay).toHaveBeenCalled()
  expect(api.startTaste).toHaveBeenCalledTimes(1)
  expect(api.startTaste).toHaveBeenLastCalledWith(song.id, 'htdemucs', 30)
  expect(status('melband-roformer')).toBe('대기')
  setJob('job-a', { status: 'running', stage: 'separate', progress: 0.42 }); await harness!.flush()
  expect(status('htdemucs')).toBe('진행 42%')
  expect(findElement(harness!.tree, (item) => item.props.role === 'status' && item.props['aria-label'] === 'htdemucs 맛보기 상태')).toBeDefined()
  results = [result('a1', 'htdemucs')]
  setJob('job-a', { status: 'done', result: { taste_id: 'a1' } }); await harness!.flush(); await harness!.flush(); await harness!.flush()
  expect(api.startTaste).toHaveBeenCalledTimes(2)
  expect(api.startTaste).toHaveBeenLastCalledWith(song.id, 'melband-roformer', 30)
  expect(status('htdemucs')).toBe('완료'); expect(status('melband-roformer')).toBe('완료')
  expect(api.listTastes.mock.calls.length).toBeGreaterThanOrEqual(3)
})

it('실패하면 다시 시도할 수 있고 취소하면 남은 대기도 취소된다', async () => {
  api.startTaste.mockRejectedValueOnce(new Error('x')).mockResolvedValue({ taste_id: 'a1', job_id: 'job-b' })
  await mount()
  await click(named('맛보기'))
  expect(status('htdemucs')).toBe('실패')
  await click(named('htdemucs 다시 시도'))
  expect(api.startTaste).toHaveBeenCalledTimes(2)
  expect(status('htdemucs')).toBe('진행 중')
  await click(named('맛보기 취소'))
  expect(api.cancelJob).toHaveBeenCalledWith('job-b')
  setJob('job-b', { status: 'cancelled' }); await harness!.flush(); await harness!.flush()
  expect(status('htdemucs')).toBe('취소됨')
  expect(findElement(harness!.tree, (item) => item.props.children === '맛보기 취소')).toBeUndefined()
})

it('작업 실패 메시지를 보여 준다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-c' })
  await mount(); await click(named('맛보기'))
  setJob('job-c', { status: 'failed', error: '실패: 모델 오류' }); await harness!.flush(); await harness!.flush()
  expect(status('htdemucs')).toBe('실패')
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '실패: 모델 오류')).toBeDefined()
})

it('맛보기 전에도 원곡 구간을 듣고 44.1kHz 컨텍스트 하나를 쓰며 닫으면 놓는다', async () => {
  await mount()
  expect(radio('taste-listen', 'mr').props.disabled).toBe(true)
  await click(named('맛보기 재생'))
  expect(api.tasteSource).toHaveBeenCalledWith(song.id, 30)
  expect(FakeContext.all).toHaveLength(1)
  expect(FakeContext.all[0].options).toEqual({ sampleRate: 44100 })
  expect(onBeforePlay).toHaveBeenCalled()
  expect(FakeContext.all[0].sources.at(-1)?.start).toHaveBeenCalledWith(0.02, 0)
  harness!.unmount(); harness = undefined
  await Promise.resolve()
  expect(FakeContext.all[0].closed).toBe(true)
})

it('모델·MR/보컬·원곡을 바꿔도 같은 위치에서 이어 재생한다', async () => {
  results = [result('a1', 'htdemucs'), result('b22', 'melband-roformer'), result('old', 'htdemucs', 90), result('bad', 'htdemucs', 30, false)]
  await mount()
  expect(radio('taste-model', 'a1').props.checked).toBe(true)
  expect(findElement(harness!.tree, (item) => Array.isArray(item.props.children) && item.props.children.join('') === '원곡·모델·MR 방식이 바뀌어 맞지 않는 이전 결과 1개는 숨겼습니다.')).toBeDefined()
  await click(named('맛보기 재생'))
  expect(api.tasteTrack).toHaveBeenLastCalledWith(song.id, 'a1', 'mr')
  const context = FakeContext.all[0]
  context.currentTime = 5.02
  await pick(radio('taste-model', 'b22'))
  expect(api.tasteTrack).toHaveBeenLastCalledWith(song.id, 'b22', 'mr')
  const second = context.sources.at(-1)!
  expect(second.start.mock.calls[0][1]).toBeCloseTo(5, 5)
  expect(context.sources[0].stop).toHaveBeenCalled()
  context.currentTime = 7.04
  await pick(radio('taste-listen', 'vocals'))
  expect(context.sources.at(-1)!.start.mock.calls[0][1]).toBeCloseTo(7, 5)
  context.currentTime = 8.06
  await pick(radio('taste-listen', 'source'))
  expect(api.tasteSource).toHaveBeenCalledWith(song.id, 30)
  expect(context.sources.at(-1)!.start.mock.calls[0][1]).toBeCloseTo(8, 5)
  // 반복을 켜면 소스가 반복하고 같은 위치에서 이어진다.
  await click(labelled('맛보기 반복'))
  expect(context.sources.at(-1)!.loop).toBe(true)
  // 이전 구간을 고르면 멈추고 그 구간으로 바뀐다.
  await click(named('1:30.00부터'))
  expect(labelled('맛보기 시작 위치').props.value).toBe('1:30.00')
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 재생')).toBeDefined()
  expect(radio('taste-model', 'old').props.checked).toBe(true)
})

it('만들기를 누르거나 설정 단계를 벗어나면 재생을 멈춘다', async () => {
  await mount()
  await click(named('맛보기 재생'))
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 멈춤')).toBeDefined()
  props = { ...props, stopToken: 1 }; harness!.rerender(); await harness!.flush()
  expect(FakeContext.all[0].sources.at(-1)!.stop).toHaveBeenCalled()
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 재생')).toBeDefined()
})

it('곡 끝에 너무 가까운 시작을 직접 넣으면 맛보기를 끈다', async () => {
  await mount()
  ;(labelled('맛보기 시작 위치').props.onChange as (event: object) => void)({ target: { value: '4:57' } }); await settle()
  expect(named('맛보기').props.disabled).toBe(true)
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '곡 끝에서 5초 이상 앞에서 시작해 주세요.')).toBeDefined()
})

const tag = (source: FakeSource | undefined) => (source?.buffer as unknown as { tag: number } | null)?.tag
const playingSource = (context: FakeContext) => context.sources.filter((item) => item.start.mock.calls.length && !item.stop.mock.calls.length).at(-1)

it('재생 중 새 결과가 와도 화면의 모델 선택과 소리가 같다(재현 1)', async () => {
  results = [result('a1', 'htdemucs')]
  api.startTaste.mockResolvedValue({ taste_id: 'b22', job_id: 'job-m' })
  await mount({ selectedModel: 'melband-roformer' })
  ;(checkbox('melband-roformer').props.onChange as (event: object) => void)({ target: { checked: true } }); await harness!.flush()
  ;(checkbox('htdemucs').props.onChange as (event: object) => void)({ target: { checked: false } }); await harness!.flush()
  await click(named('맛보기 재생'))
  const context = FakeContext.all[0]
  expect(tag(playingSource(context))).toBe(2)
  await click(named('맛보기'))
  results = [result('a1', 'htdemucs'), result('b22', 'melband-roformer')]
  setJob('job-m', { status: 'done', result: { taste_id: 'b22' } }); await settle()
  expect(radio('taste-model', 'a1').props.checked).toBe(true)
  expect(radio('taste-model', 'b22').props.checked).toBe(false)
  expect(radio('taste-listen', 'mr').props.checked).toBe(true)
  expect(tag(playingSource(context))).toBe(2)
  // 멈춰도 듣던 선택이 그대로 남는다.
  await click(named('맛보기 멈춤'))
  expect(radio('taste-model', 'a1').props.checked).toBe(true)
})

it('원곡 재생 중 첫 결과가 와도 듣기 선택은 원곡 그대로다(재현 2)', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-s' })
  await mount()
  await click(named('맛보기 재생'))
  const context = FakeContext.all[0]
  expect(tag(playingSource(context))).toBe(7)
  await click(named('맛보기'))
  results = [result('a1', 'htdemucs')]
  setJob('job-s', { status: 'done', result: { taste_id: 'a1' } }); await settle()
  expect(radio('taste-listen', 'source').props.checked).toBe(true)
  expect(radio('taste-listen', 'mr').props.checked).toBe(false)
  expect(tag(playingSource(context))).toBe(7)
  // 같은 위치에서 MR로 바꿀 수 있다.
  await pick(radio('taste-listen', 'mr'))
  expect(tag(playingSource(context))).toBe(2)
  expect(radio('taste-listen', 'mr').props.checked).toBe(true)
})

it('배율이 1을 넘는 결과는 공통 감쇠로 클리핑 없이, 전환해도 음량이 같다', async () => {
  results = [result('a1', 'htdemucs', 30, true, { mr: 1.2, vocals: 3, mix: 1.5 }), result('b22', 'melband-roformer', 30, true, { mr: 2, vocals: 2.5, mix: 1.5 })]
  api.tasteTrack.mockImplementation(async (_id: string, tasteId: string, kind: string) => ({ data: Uint8Array.of(tasteId.length).buffer, gain: kind === 'vocals' ? (tasteId === 'a1' ? 3 : 2.5) : (tasteId === 'a1' ? 1.2 : 2) }))
  api.tasteSource.mockImplementation(async () => ({ data: Uint8Array.of(7).buffer, gain: 1.5 }))
  await mount()
  await click(named('맛보기 재생'))
  const context = FakeContext.all[0]
  const master = context.gains[0]
  expect(master.gain.value).toBeCloseTo(1 / 3)
  const peak = () => master.gain.value * context.gains.at(-1)!.gain.value
  expect(peak()).toBeCloseTo(1.2 / 3)
  await pick(radio('taste-listen', 'vocals'))
  expect(master.gain.value).toBeCloseTo(1 / 3); expect(peak()).toBeCloseTo(1)
  await pick(radio('taste-model', 'b22'))
  expect(master.gain.value).toBeCloseTo(1 / 3); expect(peak()).toBeLessThanOrEqual(1)
  await pick(radio('taste-listen', 'source'))
  expect(master.gain.value).toBeCloseTo(1 / 3); expect(peak()).toBeCloseTo(0.5)
})

it('받기 작업 스트림이 끊기면 오류를 보이고 다시 받을 수 있다', async () => {
  await mount()
  await click(named('melband-roformer-karaoke 받기'))
  jobs.states.set('pull-1', { snapshot: null, lastSequence: 0, error: '작업 진행 상황에 다시 연결할 수 없습니다.' })
  harness!.rerender(); await settle()
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '작업 진행 상황에 다시 연결할 수 없습니다.')).toBeDefined()
  expect(named('melband-roformer-karaoke 받기').props.disabled).toBe(false)
})

it('요청 응답 전에 취소하면 응답으로 받은 작업을 바로 취소한다', async () => {
  let resolve!: (value: { taste_id: string; job_id: string }) => void
  api.startTaste.mockImplementation(() => new Promise((done) => { resolve = done }))
  await mount()
  await click(named('맛보기'))
  await click(named('맛보기 취소'))
  expect(api.cancelJob).not.toHaveBeenCalled()
  resolve({ taste_id: 'a1', job_id: 'job-late' }); await settle()
  expect(api.cancelJob).toHaveBeenCalledWith('job-late')
})

it('게시 직후 취소로 끝나도 결과가 저장돼 있으면 완료로 보인다', async () => {
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-x' })
  await mount()
  await click(named('맛보기'))
  results = [result('a1', 'htdemucs')]
  setJob('job-x', { status: 'cancelled' }); await settle()
  expect(status('htdemucs')).toBe('완료')
  expect(radio('taste-model', 'a1').props.checked).toBe(true)
})

it('기본 시작 위치는 20초가 곡 안에 들어가게 맞춘다(곡 끝 근처 재생 위치)', async () => {
  expect(initialTasteStart(297.4, 300)).toBe(280)
  expect(initialTasteStart(5, 15)).toBe(0)
  expect(initialTasteStart(0, 25)).toBe(5)
  expect(initialTasteStart(100.9, 0)).toBe(100)
  await mount({ position: 297.4 })
  expect(labelled('맛보기 시작 위치').props.value).toBe('4:40.00')
  expect(named('맛보기').props.disabled).toBe(false)
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert')).toBeUndefined()
})

it('재생 중 새 결과가 와도 감쇠를 바꾸지 않고, 전환할 때 반영해 클리핑이 없다', async () => {
  api.tasteSource.mockImplementation(async () => ({ data: Uint8Array.of(7).buffer, gain: 1.5 }))
  api.tasteTrack.mockImplementation(async (_id: string, tasteId: string, kind: string) => ({ data: Uint8Array.of(tasteId.length).buffer, gain: kind === 'vocals' ? 3 : 1 }))
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-g' })
  await mount()
  await click(named('맛보기 재생'))
  const context = FakeContext.all[0]
  const master = context.gains[0]
  expect(master.gain.value).toBeCloseTo(1 / 1.5)
  await click(named('맛보기'))
  results = [result('a1', 'htdemucs', 30, true, { mr: 1, vocals: 3, mix: 1.5 })]
  setJob('job-g', { status: 'done', result: { taste_id: 'a1' } }); await settle()
  // 같은 원곡을 듣는 중에는 음량이 그대로다.
  expect(master.gain.value).toBeCloseTo(1 / 1.5)
  expect(tag(playingSource(context))).toBe(7)
  await pick(radio('taste-listen', 'vocals'))
  expect(master.gain.value).toBeCloseTo(1 / 3)
  expect(master.gain.value * context.gains.at(-1)!.gain.value).toBeLessThanOrEqual(1 + 1e-9)
})

it('음원을 받는 중 설정 단계를 벗어나면 응답 뒤에도 재생을 시작하지 않는다', async () => {
  let resolve!: (value: { data: ArrayBuffer; gain: number }) => void
  api.tasteSource.mockImplementation(() => new Promise((done) => { resolve = done }))
  await mount()
  void (named('맛보기 재생').props.onClick as () => Promise<void>)(); await settle()
  props = { ...props, active: false }; harness!.rerender(); await settle()
  resolve(bytes(7)); await settle()
  const context = FakeContext.all[0]
  expect(context.sources.filter((item) => item.start.mock.calls.length && !item.stop.mock.calls.length)).toHaveLength(0)
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 멈춤')).toBeUndefined()
})

it('재생 중인 결과가 목록에서 빠지면 멈춘다', async () => {
  results = [result('a1', 'htdemucs'), result('b22', 'melband-roformer')]
  api.startTaste.mockResolvedValue({ taste_id: 'c333', job_id: 'job-r' })
  await mount()
  await click(named('맛보기 재생'))
  const context = FakeContext.all[0]
  expect(tag(playingSource(context))).toBe(2)
  ;(labelled('맛보기 시작 위치').props.onChange as (event: object) => void)({ target: { value: '0:30.00' } }); await settle()
  await click(named('맛보기'))
  results = [result('b22', 'melband-roformer'), result('c333', 'htdemucs')]
  setJob('job-r', { status: 'done', result: { taste_id: 'c333' } }); await settle()
  expect(playingSource(context)).toBeUndefined()
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 재생')).toBeDefined()
})

it('상태 줄은 구간마다 따로이고 다른 구간 요청은 대기열에 들어간다', async () => {
  api.startTaste.mockImplementation(async (_id: string, modelId: string, at: number) => ({ taste_id: `${modelId}-${at}`, job_id: `job-${at}` }))
  await mount()
  await click(named('맛보기'))
  expect(status('htdemucs')).toBe('진행 중')
  ;(labelled('맛보기 시작 위치').props.onChange as (event: object) => void)({ target: { value: '0:40' } }); await settle()
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === 'htdemucs 맛보기 상태')).toBeUndefined()
  await click(named('맛보기'))
  expect(status('htdemucs')).toBe('대기')
  setJob('job-30', { status: 'done', result: { taste_id: 'htdemucs-30' } }); await settle()
  expect(api.startTaste).toHaveBeenLastCalledWith(song.id, 'htdemucs', 40)
  expect(status('htdemucs')).toBe('진행 중')
  ;(labelled('맛보기 시작 위치').props.onChange as (event: object) => void)({ target: { value: '0:30.00' } }); await settle()
  expect(status('htdemucs')).toBe('완료')
})

it('체크를 손대기 전에는 Modal의 선택 모델을 따라간다', async () => {
  await mount()
  props = { ...props, selectedModel: 'melband-roformer' }; harness!.rerender(); await settle()
  expect(checkbox('melband-roformer').props.checked).toBe(true)
  expect(checkbox('htdemucs').props.checked).toBe(false)
  ;(checkbox('htdemucs').props.onChange as (event: object) => void)({ target: { checked: true } }); await settle()
  props = { ...props, selectedModel: 'htdemucs' }; harness!.rerender(); await settle()
  expect(checkbox('melband-roformer').props.checked).toBe(true)
  expect(checkbox('htdemucs').props.checked).toBe(true)
})

it('반복 토글은 소스를 다시 시작하지 않고 감쇠도 그대로이며, 다른 소리로 바꾸면 새 소스 시작 전에 감쇠를 확정한다', async () => {
  api.tasteSource.mockImplementation(async () => ({ data: Uint8Array.of(7).buffer, gain: 1.5 }))
  api.tasteTrack.mockImplementation(async (_id: string, tasteId: string, kind: string) => ({ data: Uint8Array.of(tasteId.length).buffer, gain: kind === 'vocals' ? 3 : 1 }))
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-l' })
  await mount()
  await click(named('맛보기 재생'))
  const context = FakeContext.all[0]
  const master = context.gains[0]
  await click(named('맛보기'))
  results = [result('a1', 'htdemucs', 30, true, { mr: 1, vocals: 3, mix: 1.5 })]
  setJob('job-l', { status: 'done', result: { taste_id: 'a1' } }); await settle()
  const before = context.sources.length
  await click(labelled('맛보기 반복'))
  // 반복은 지금 소스의 loop만 바꾼다(다시 시작하지 않음).
  expect(context.sources.length).toBe(before)
  expect(playingSource(context)!.loop).toBe(true)
  expect(master.gain.value).toBeCloseTo(1 / 1.5)
  expect(master.gain.setTargetAtTime).not.toHaveBeenCalled()
  await pick(radio('taste-listen', 'vocals'))
  // 다른 소리로 바꿀 때는 램프 없이 새 소스 시작 전에 확정한다 — 시작 시각에 master×node ≤ 1.
  expect(master.gain.setTargetAtTime).not.toHaveBeenCalled()
  const started = playingSource(context)!
  const startAt = started.start.mock.calls[0][0] as number
  const node = context.gains.at(-1)!
  expect(master.gain.valueAt(startAt) * node.gain.valueAt(startAt)).toBeLessThanOrEqual(1 + 1e-9)
  expect(master.gain.valueAt(startAt)).toBeCloseTo(1 / 3)})

it('원곡을 듣는 중 가리키던 결과가 빠지면 MR/보컬은 남은 유효 결과를 가리킨다', async () => {
  results = [result('a1', 'htdemucs')]
  api.startTaste.mockResolvedValue({ taste_id: 'c333', job_id: 'job-v' })
  await mount()
  await pick(radio('taste-listen', 'source'))
  await click(named('맛보기 재생'))
  await click(named('맛보기'))
  results = [result('c333', 'htdemucs')]
  setJob('job-v', { status: 'done', result: { taste_id: 'c333' } }); await settle()
  expect(radio('taste-listen', 'source').props.checked).toBe(true)
  expect(radio('taste-model', 'c333').props.checked).toBe(true)
  expect(radio('taste-listen', 'mr').props.disabled).toBe(false)
  await pick(radio('taste-listen', 'mr'))
  expect(api.tasteTrack).toHaveBeenLastCalledWith(song.id, 'c333', 'mr')
  expect(api.tasteTrack).not.toHaveBeenCalledWith(song.id, 'a1', 'mr')
})

it('겹친 음원 받기가 모두 끝날 때까지 불러오는 중이고, 빠르게 바꾸면 마지막 선택만 남는다', async () => {
  results = [result('a1', 'htdemucs')]
  const waits: Record<string, (value: { data: ArrayBuffer; gain: number }) => void> = {}
  await mount()
  await click(named('맛보기 재생'))
  const context = FakeContext.all[0]
  api.tasteTrack.mockImplementation((_id: string, tasteId: string, kind: string) => new Promise((done) => { waits[`${tasteId}:${kind}`] = done }))
  api.tasteSource.mockImplementation(() => new Promise((done) => { waits.source = done }))
  void (radio('taste-listen', 'vocals').props.onChange as () => Promise<void>)(); await settle()
  void (radio('taste-listen', 'source').props.onChange as () => Promise<void>)(); await settle()
  const loading = () => findElement(harness!.tree, (item) => item.props.role === 'status' && typeof item.props.children === 'string' && item.props.children.endsWith('불러오는 중…'))
  waits['a1:vocals'](bytes(102)); await settle()
  expect(loading()).toBeDefined()
  expect(tag(playingSource(context))).toBe(2)
  waits.source(bytes(7)); await settle()
  expect(loading()).toBeUndefined()
  expect(tag(playingSource(context))).toBe(7)
  expect(radio('taste-listen', 'source').props.checked).toBe(true)
})

it('마지막 작업이 끝난 직후 누른 맛보기도 바로 시작한다', async () => {
  let list!: (value: { items: TasteResult[]; mr_method: 'stems' }) => void
  api.startTaste.mockResolvedValueOnce({ taste_id: 'a1', job_id: 'job-1' }).mockResolvedValue({ taste_id: 'a2', job_id: 'job-2' })
  await mount()
  await click(named('맛보기'))
  ;(checkbox('melband-roformer').props.onChange as (event: object) => void)({ target: { checked: true } }); await settle()
  api.listTastes.mockImplementation(() => new Promise((done) => { list = done }))
  setJob('job-1', { status: 'done', result: { taste_id: 'a1' } }); await settle()
  // 목록 응답 → 대기열이 비어 끝나는 순간, 다시 그리기 전의 버튼(작업 중으로 그려진)을 누른다.
  const stale = named('맛보기')
  list({ items: [result('a1', 'htdemucs')], mr_method: 'stems' })
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
  ;(stale.props.onClick as () => void)()
  await settle()
  expect(api.startTaste).toHaveBeenCalledTimes(2)
  expect(api.startTaste).toHaveBeenLastCalledWith(song.id, 'melband-roformer', 30)
})

it('음원을 받는 중 새 결과가 와도 모델 선택이 옮겨 가지 않는다', async () => {
  results = [result('a1', 'htdemucs')]
  let resolve!: (value: { data: ArrayBuffer; gain: number }) => void
  api.tasteTrack.mockImplementation(() => new Promise((done) => { resolve = done }))
  api.startTaste.mockResolvedValue({ taste_id: 'b22', job_id: 'job-p' })
  await mount()
  ;(checkbox('melband-roformer').props.onChange as (event: object) => void)({ target: { checked: true } }); await settle()
  ;(checkbox('htdemucs').props.onChange as (event: object) => void)({ target: { checked: false } }); await settle()
  await click(named('맛보기'))
  void (named('맛보기 재생').props.onClick as () => Promise<void>)(); await settle()
  results = [result('a1', 'htdemucs'), result('b22', 'melband-roformer')]
  setJob('job-p', { status: 'done', result: { taste_id: 'b22' } }); await settle()
  expect(radio('taste-model', 'a1').props.checked).toBe(true)
  resolve(bytes(2)); await settle()
  expect(radio('taste-model', 'a1').props.checked).toBe(true)
  expect(tag(playingSource(FakeContext.all[0]))).toBe(2)
})

it('맛보기 작업 스트림이 끊기면 그 줄은 실패이고 다음 대기 항목으로 넘어간다', async () => {
  api.startTaste.mockImplementation(async (_id: string, modelId: string) => ({ taste_id: modelId, job_id: `job-${modelId}` }))
  await mount()
  ;(checkbox('melband-roformer').props.onChange as (event: object) => void)({ target: { checked: true } }); await settle()
  await click(named('맛보기'))
  jobs.states.set('job-htdemucs', { snapshot: null, lastSequence: 0, error: '작업 진행 상황을 읽을 수 없습니다.' })
  harness!.rerender(); await settle()
  expect(status('htdemucs')).toBe('실패')
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '작업 진행 상황을 읽을 수 없습니다.')).toBeDefined()
  expect(api.startTaste).toHaveBeenLastCalledWith(song.id, 'melband-roformer', 30)
  expect(status('melband-roformer')).toBe('진행 중')
})

it('모델을 고른 적 없이 받는 중 Modal 선택 모델의 결과가 와도 화면은 기다리는 소리 그대로다', async () => {
  results = [result('b22', 'melband-roformer')]
  let resolve!: (value: { data: ArrayBuffer; gain: number }) => void
  api.tasteTrack.mockImplementation(() => new Promise((done) => { resolve = done }))
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-h' })
  await mount()
  await click(named('맛보기'))
  expect(radio('taste-model', 'b22').props.checked).toBe(true)
  void (named('맛보기 재생').props.onClick as () => Promise<void>)(); await settle()
  results = [result('b22', 'melband-roformer'), result('a1', 'htdemucs')]
  setJob('job-h', { status: 'done', result: { taste_id: 'a1' } }); await settle()
  expect(radio('taste-model', 'b22').props.checked).toBe(true)
  expect(radio('taste-model', 'a1').props.checked).toBe(false)
  resolve(bytes(3)); await settle()
  expect(radio('taste-model', 'b22').props.checked).toBe(true)
  expect(tag(playingSource(FakeContext.all[0]))).toBe(3)
})

it('받는 중 고른 결과가 목록에서 빠지면 재생을 시작하지 않는다', async () => {
  results = [result('a1', 'htdemucs')]
  let resolve!: (value: { data: ArrayBuffer; gain: number }) => void
  api.tasteTrack.mockImplementation(() => new Promise((done) => { resolve = done }))
  api.startTaste.mockResolvedValue({ taste_id: 'c333', job_id: 'job-gone' })
  await mount()
  await click(named('맛보기'))
  void (named('맛보기 재생').props.onClick as () => Promise<void>)(); await settle()
  results = [result('c333', 'melband-roformer')]
  setJob('job-gone', { status: 'done', result: { taste_id: 'c333' } }); await settle()
  resolve(bytes(2)); await settle()
  expect(playingSource(FakeContext.all[0])).toBeUndefined()
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 재생')).toBeDefined()
  // 조용히 시작하지 않는다(오류로 끝나지 않음).
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert')).toBeUndefined()
})

it('받는 중에 듣기를 바꾸면 마지막 선택으로 이어 재생한다', async () => {
  results = [result('a1', 'htdemucs')]
  const waits: Record<string, (value: { data: ArrayBuffer; gain: number }) => void> = {}
  api.tasteTrack.mockImplementation((_id: string, tasteId: string, kind: string) => new Promise((done) => { waits[`${tasteId}:${kind}`] = done }))
  await mount()
  void (named('맛보기 재생').props.onClick as () => Promise<void>)(); await settle()
  void (radio('taste-listen', 'vocals').props.onChange as () => Promise<void>)(); await settle()
  waits['a1:mr'](bytes(2)); await settle()
  const context = FakeContext.all[0]
  expect(playingSource(context)).toBeUndefined()
  waits['a1:vocals'](bytes(102)); await settle()
  expect(tag(playingSource(context))).toBe(102)
  expect(radio('taste-listen', 'vocals').props.checked).toBe(true)
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 멈춤')).toBeDefined()
})

it('받는 중 만들기를 누르면(설정 단계 유지) 응답 뒤에도 재생을 시작하지 않는다', async () => {
  let resolve!: (value: { data: ArrayBuffer; gain: number }) => void
  api.tasteSource.mockImplementation(() => new Promise((done) => { resolve = done }))
  await mount()
  void (named('맛보기 재생').props.onClick as () => Promise<void>)(); await settle()
  props = { ...props, stopToken: 1 }; harness!.rerender(); await settle()
  resolve(bytes(7)); await settle()
  expect(FakeContext.all[0].sources.filter((item) => item.start.mock.calls.length)).toHaveLength(0)
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 재생')).toBeDefined()
})

it('컨텍스트 resume을 기다리는 중에 숨겨지면 재생을 시작하지 않는다', async () => {
  FakeContext.hold = true
  await mount()
  void (named('맛보기 재생').props.onClick as () => Promise<void>)(); await settle()
  expect(FakeContext.waiting).toHaveLength(1)
  props = { ...props, active: false }; harness!.rerender(); await settle()
  for (const done of FakeContext.waiting.splice(0)) done()
  await settle()
  expect(FakeContext.all[0].sources.filter((item) => item.start.mock.calls.length)).toHaveLength(0)
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 멈춤')).toBeUndefined()
})

it('재생 위치가 있고 곡 길이를 메타데이터로 알게 되면 기본값에도 길이−20 상한을 적용한다', async () => {
  const elements: Array<{ duration: number; onloadedmetadata: (() => void) | null }> = []
  vi.stubGlobal('Audio', class { preload = ''; src = ''; duration = 0; onloadedmetadata: (() => void) | null = null; constructor() { elements.push(this) } removeAttribute() {} load() {} })
  await mount({ position: 95.4, duration: 0 })
  expect(labelled('맛보기 시작 위치').props.value).toBe('1:35.00')
  elements[0].duration = 100; elements[0].onloadedmetadata?.(); await settle()
  expect(labelled('맛보기 시작 위치').props.value).toBe('1:20.00')
  // 사용자가 고친 값은 그대로 둔다.
  harness!.unmount(); elements.length = 0
  await mount({ position: 95.4, duration: 0 })
  ;(labelled('맛보기 시작 위치').props.onChange as (event: object) => void)({ target: { value: '1:30' } }); await settle()
  elements[0].duration = 100; elements[0].onloadedmetadata?.(); await settle()
  expect(labelled('맛보기 시작 위치').props.value).toBe('1:30')
})

it('멈춘 상태에서 듣기·모델을 바꾸면 재생을 시작하지 않는다(받던 음원이 늦게 와도)', async () => {
  results = [result('a1', 'htdemucs'), result('b22', 'melband-roformer')]
  const waits: Record<string, (value: { data: ArrayBuffer; gain: number }) => void> = {}
  api.tasteTrack.mockImplementation((_id: string, tasteId: string, kind: string) => new Promise((done) => { waits[`${tasteId}:${kind}`] = done }))
  await mount()
  void (named('맛보기 재생').props.onClick as () => void)(); await settle()
  props = { ...props, stopToken: 1 }; harness!.rerender(); await settle()
  await pick(radio('taste-listen', 'vocals'))
  await pick(radio('taste-model', 'b22'))
  expect(api.tasteTrack).toHaveBeenCalledTimes(1)
  waits['a1:mr'](bytes(2)); await settle()
  expect(FakeContext.all[0].sources.filter((item) => item.start.mock.calls.length)).toHaveLength(0)
  expect(radio('taste-model', 'b22').props.checked).toBe(true)
  expect(radio('taste-listen', 'vocals').props.checked).toBe(true)
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 재생')).toBeDefined()
})

it('받는 중 켠 반복이 재생 시작 때 적용된다', async () => {
  let resolve!: (value: { data: ArrayBuffer; gain: number }) => void
  api.tasteSource.mockImplementation(() => new Promise((done) => { resolve = done }))
  await mount()
  void (named('맛보기 재생').props.onClick as () => void)(); await settle()
  await click(labelled('맛보기 반복'))
  resolve(bytes(7)); await settle()
  expect(playingSource(FakeContext.all[0])!.loop).toBe(true)
  expect(labelled('맛보기 반복').props['aria-pressed']).toBe(true)
})

it('멈췄다 같은 원곡을 다시 틀면 그 사이 새 결과가 와도 음량이 같다', async () => {
  api.tasteSource.mockImplementation(async () => ({ data: Uint8Array.of(7).buffer, gain: 1.5 }))
  api.startTaste.mockResolvedValue({ taste_id: 'a1', job_id: 'job-q' })
  await mount()
  await click(named('맛보기 재생'))
  const context = FakeContext.all[0]
  const master = context.gains[0]
  await click(named('맛보기 멈춤'))
  await click(named('맛보기'))
  results = [result('a1', 'htdemucs', 30, true, { mr: 1, vocals: 3, mix: 1.5 })]
  setJob('job-q', { status: 'done', result: { taste_id: 'a1' } }); await settle()
  // 새 결과가 자동 선택되지만 듣기는 원곡 그대로
  expect(radio('taste-listen', 'source').props.checked).toBe(true)
  await click(named('맛보기 재생'))
  const startAt = playingSource(context)!.start.mock.calls[0][0] as number
  expect(master.gain.valueAt(startAt)).toBeCloseTo(1 / 1.5)
})

it('다른 구간으로 바꾸면 재생 중인 소스가 실제로 멈춘다', async () => {
  await mount()
  await click(named('맛보기 재생'))
  const source = playingSource(FakeContext.all[0])!
  ;(labelled('맛보기 시작 위치').props.onChange as (event: object) => void)({ target: { value: '0:40' } }); await settle()
  expect(source.stop).toHaveBeenCalled()
  expect(playingSource(FakeContext.all[0])).toBeUndefined()
  expect(labelled('맛보기 재생 위치').props.children).toEqual(['0:00.00', ' / ', '0:20.00'])
})

it('멈춘 뒤 늦게 실패한 받기는 오류를 띄우지 않는다', async () => {
  let reject!: (reason: unknown) => void
  api.tasteSource.mockImplementation(() => new Promise((_done, fail) => { reject = fail }))
  await mount()
  void (named('맛보기 재생').props.onClick as () => void)(); await settle()
  props = { ...props, active: false }; harness!.rerender(); await settle()
  reject(new Error('늦은 실패')); await settle()
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert')).toBeUndefined()
})

const statusText = () => findElement(harness!.tree, (item) => item.props.role === 'status' && typeof item.props.children === 'string' && item.props.children.endsWith('불러오는 중…'))?.props.children

it('받는 중에는 ⏸로 취소할 수 있고, 그 뒤 남은 받기는 ▶를 막거나 불러오는 중을 띄우지 않는다', async () => {
  let resolve!: (value: { data: ArrayBuffer; gain: number }) => void
  api.tasteSource.mockImplementation(() => new Promise((done) => { resolve = done }))
  await mount()
  void (named('맛보기 재생').props.onClick as () => void)(); await settle()
  expect(statusText()).toBe('원곡 불러오는 중…')
  await click(named('맛보기 멈춤'))
  expect(statusText()).toBeUndefined()
  expect(named('맛보기 재생').props.disabled).toBe(false)
  resolve(bytes(7)); await settle()
  expect(FakeContext.all[0].sources.filter((item) => item.start.mock.calls.length)).toHaveLength(0)
  // 받아 둔 음원으로 다시 ▶하면 바로 재생된다.
  await click(named('맛보기 재생'))
  expect(tag(playingSource(FakeContext.all[0]))).toBe(7)
})

it('재생 중 모델을 바꾸고 받기 전에 보컬을 누르면 고른 모델의 보컬로 바뀐다', async () => {
  results = [result('a1', 'htdemucs'), result('b22', 'melband-roformer')]
  await mount()
  await click(named('맛보기 재생'))
  const context = FakeContext.all[0]
  const waits: Record<string, (value: { data: ArrayBuffer; gain: number }) => void> = {}
  api.tasteTrack.mockImplementation((_id: string, tasteId: string, kind: string) => new Promise((done) => { waits[`${tasteId}:${kind}`] = done }))
  void (radio('taste-model', 'b22').props.onChange as () => void)(); await settle()
  void (radio('taste-listen', 'vocals').props.onChange as () => void)(); await settle()
  // 화면은 지금 나는 소리(a1 MR), 상태 줄은 기다리는 소리
  expect(radio('taste-model', 'a1').props.checked).toBe(true)
  expect(statusText()).toBe('보컬 · melband-roformer 불러오는 중…')
  expect(waits['b22:vocals']).toBeDefined()
  waits['b22:vocals'](bytes(103)); await settle()
  expect(tag(playingSource(context))).toBe(103)
  expect(radio('taste-model', 'b22').props.checked).toBe(true)
  expect(radio('taste-listen', 'vocals').props.checked).toBe(true)
})

it('재생을 시작하지 못하면 오류를 보이고 멈춘 상태로 돌아간다', async () => {
  await mount()
  await click(named('맛보기 재생'))
  harness!.unmount()
  FakeContext.all = []
  vi.stubGlobal('AudioContext', class extends FakeContext { async resume() { throw new Error('오디오 장치를 열 수 없습니다.') } })
  await mount()
  await click(named('맛보기 재생'))
  expect(findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '맛보기를 재생하지 못했습니다.')).toBeDefined()
  expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '맛보기 재생')).toBeDefined()
})
