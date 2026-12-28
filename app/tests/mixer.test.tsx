import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findElement, HookHarness } from './hookHarness'
import type { Api, Song } from '@/lib/api'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { useState } from 'react'
import { Spinner } from '@/components/Spinner'
import { laneMutes } from '@/features/editor/LaneHeads'
import { Mixer } from '@/features/editor/Mixer'
import { MixerEngine } from '@/features/editor/mixerEngine'
import { useMixer, type LaneName } from '@/features/editor/useMixer'
import { exportDefaults, snapshot, songOf, songSource } from './fixtures'

class FakeGain {
  gain = { value: 1 }
  connect = vi.fn()
  disconnect = vi.fn()
}
class FakeSource {
  buffer: AudioBuffer | null = null
  loop = false
  loopStart = 0
  loopEnd = 0
  onended: (() => void) | null = null
  connect = vi.fn()
  disconnect = vi.fn()
  stop = vi.fn()
  start = vi.fn()
}
class FakeContext {
  static all: FakeContext[] = []
  currentTime = 0
  destination = {}
  gains: FakeGain[] = []
  sources: FakeSource[] = []
  options: AudioContextOptions | undefined
  closed = false
  decodeActive = 0
  decodeMax = 0
  waitDecode: (() => void) | null = null
  holdDecode = false
  constructor(options?: AudioContextOptions) { this.options = options; FakeContext.all.push(this) }
  createGain() { const node = new FakeGain(); this.gains.push(node); return node }
  createBufferSource() { const source = new FakeSource(); this.sources.push(source); return source }
  async decodeAudioData(data: ArrayBuffer): Promise<AudioBuffer> {
    this.decodeActive += 1; this.decodeMax = Math.max(this.decodeActive, this.decodeMax)
    if (this.holdDecode) await new Promise<void>((resolve) => { this.waitDecode = resolve })
    this.decodeActive -= 1
    return { duration: new Uint8Array(data)[0] === 3 ? 20 : 100 } as AudioBuffer
  }
  static hold = false
  static pending: Array<() => void> = []
  async resume() { if (FakeContext.hold) await new Promise<void>((resolve) => FakeContext.pending.push(resolve)) }
  async close() { this.closed = true }
}
const song: Song = songOf({ id: '20261113-abcdef', title: '곡', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'x', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: exportDefaults({ guide_level_db: -6, mr_method: 'subtract' }), note_count: 2, last_job: null })
const bytes = (n: number) => Uint8Array.of(n).buffer
let harness: HookHarness | undefined
let visible: boolean
let currentSong: Song
let mixer: ReturnType<typeof useMixer>['mixer']
let mixerClock: ReturnType<typeof useMixer>['clock']
let api: Api
let latestPosition = 0
let latestPlaying = false
let latestRepeating = false
let activeBlock: { show: number; hide: number } | undefined
let onSaved: (song: Song) => void

beforeEach(() => {
  vi.useFakeTimers(); FakeContext.all = []; visible = true; currentSong = song; activeBlock = { show: 2, hide: 5 }
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('window', { setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(() => fn(0), 16), cancelAnimationFrame: clearTimeout })
  vi.stubGlobal('document', { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  onSaved = () => {}
  api = {
    mixerTrack: vi.fn(async (_id: string, name: string) => ({ data: bytes(name === 'guide' ? 2 : 1), gain: name === 'mr' ? 1.5 : name === 'vocals' ? 2 : name === 'original' ? 1.2 : 3 })),
    previewPeak: vi.fn(async () => ({ reduction_db: -3 })),
    previewKey: vi.fn(async () => ({ data: bytes(3), gain: 2.5, reduction: -1 })),
    updateSong: vi.fn(async (_id: string, body: { export_defaults: { guide_level_db: number } }) => ({ ...song, export_defaults: { ...song.export_defaults, ...body.export_defaults } }))
  } as unknown as Api
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

async function mount() {
  harness = new HookHarness(() => {
    const [position, setPosition] = useState(0)
    const [playing, setPlaying] = useState(false)
    const [repeating, setRepeating] = useState(false)
    latestPosition = position; latestPlaying = playing; latestRepeating = repeating
    const result = useMixer({ api, song: currentSong, visible, position, duration: 100, setPosition, playing, setPlaying, repeating, setRepeating, block: activeBlock, onSaved })
    mixer = result.mixer; mixerClock = result.clock
    return null
  })
  await harness.flush(); await harness.flush()
}
async function flush() { await harness!.flush(); await harness!.flush() }

it('44.1kHz 시계에서 같은 시각에 시작하고 페이더·배율·음소거·마스터를 적용한다', async () => {
  const engine = new MixerEngine()
  const context = FakeContext.all[0]
  expect(context.options).toEqual({ sampleRate: 44100 })
  const abort = new AbortController()
  await engine.loadTrack(api, song.id, 'mr', 'subtract', abort.signal)
  await engine.loadTrack(api, song.id, 'vocals', 'subtract', abort.signal)
  await engine.loadTrack(api, song.id, 'guide', 'subtract', abort.signal)
  engine.setControls({ mr: { db: 6, enabled: true }, vocals: { db: 0, enabled: false }, guide: { db: -6, enabled: true }, original: { db: 0, enabled: false } })
  engine.setReduction(-3)
  expect(context.gains[0].gain.value).toBeCloseTo(10 ** (-3 / 20))
  expect(context.gains[1].gain.value).toBeCloseTo(1.5 * 10 ** (6 / 20))
  expect(context.gains[2].gain.value).toBe(0)
  expect(context.gains[3].gain.value).toBeCloseTo(3 * 10 ** (-6 / 20))
  await engine.play(4)
  expect(context.sources.map((source) => source.start.mock.calls[0])).toEqual([[0.02, 4], [0.02, 4], [0.02, 4]])
  context.currentTime = 1.02
  expect(engine.currentTime).toBeCloseTo(5)
  expect(engine.pause()).toBeCloseTo(5)
  await engine.close()
  expect(context.closed).toBe(true)
})

it('MR과 보컬을 차례로 디코드하고 가이드는 켤 때만 요청하며 떠나면 닫는다', async () => {
  let release!: () => void
  const first = new Promise<void>((resolve) => { release = resolve })
  const track = api.mixerTrack as ReturnType<typeof vi.fn>
  track.mockImplementationOnce(async () => { await first; return { data: bytes(1), gain: 1.5 } })
  await mount()
  expect(track.mock.calls.map((call: unknown[]) => call[1])).toEqual(['mr'])
  release(); for (let i = 0; i < 8 && mixer.load !== 'ready'; i += 1) await flush()
  expect(track.mock.calls.map((call: unknown[]) => call[1])).toEqual(['mr', 'vocals'])
  expect(FakeContext.all[0].decodeMax).toBe(1)
  expect(mixer.load).toBe('ready')
  await mixer.toggleGuide(); await flush()
  expect(track.mock.calls.map((call: unknown[]) => call[1])).toEqual(['mr', 'vocals', 'guide'])
  visible = false; harness!.rerender(); await flush()
  expect(FakeContext.all[0].closed).toBe(true)
})

it('음량 슬라이더는 0dB에 붙고, 슬라이더가 짧은 낮은 창에서는 붙지 않는다', async () => {
  await mount(); await flush()
  const snaps = (compact: boolean) => ['MR 음량', '보컬 음량', '가이드 음량'].map((label) => findElement(Mixer({ mixer, song: currentSong, compact, position: 0, duration: 100, keyOpen: false, onKeyOpenChange: () => {} }), (item) => item.props['aria-label'] === label)!.props.snapPoints)
  expect(snaps(false)).toEqual([[0], [0], [0]]); expect(snaps(true)).toEqual([undefined, undefined, undefined])
})

it('가이드 페이더는 드래그 중 요청하지 않고 놓을 때 저장하며 음표 없으면 켤 수 없고 그 이유는 툴팁에만 보인다', async () => {
  await mount(); await flush()
  const render = () => Mixer({ mixer, song: currentSong, compact: false, position: 0, duration: 100, keyOpen: false, onKeyOpenChange: () => {} })
  for (const db of [-5, -4, -3]) { mixer.setTrack('guide', { db }); await flush() }
  expect(api.updateSong).not.toHaveBeenCalled()
  const slider = findElement(render(), (item) => item.props['aria-label'] === '가이드 음량')!
  ;(slider.props.onPointerUp as (event: object) => void)({ currentTarget: { valueAsNumber: -3 } })
  await flush(); await flush()
  expect(api.updateSong).toHaveBeenCalledTimes(1)
  expect(api.updateSong).toHaveBeenCalledWith(song.id, { export_defaults: { guide_level_db: -3 } })
  currentSong = { ...song, note_count: 0 }; harness!.rerender(); await flush()
  const guide = findElement(render(), (item) => item.props['aria-label'] === '가이드')!
  expect(guide.props.disabled).toBe(true)
  expect(findElement(render(), (item) => item.props.content === '가이드에 사용할 음표가 없습니다.')).toBeDefined()
  expect(findElement(render(), (item) => item.props.children === '가이드에 사용할 음표가 없습니다.')).toBeUndefined()
})

it('앞선 저장 응답이 다음 드래그 값을 덮지 않는다', async () => {
  let finish!: (value: Song) => void
  const update = api.updateSong as ReturnType<typeof vi.fn>
  update.mockImplementationOnce(() => new Promise<Song>((resolve) => { finish = resolve }))
  onSaved = (value) => { currentSong = value; harness!.rerender() }
  await mount(); await flush()
  mixer.setTrack('guide', { db: -3 }); await flush(); mixer.commitGuide(-3); await flush()
  mixer.setTrack('guide', { db: -4 }); await flush()
  finish({ ...song, export_defaults: exportDefaults({ ...song.export_defaults, guide_level_db: -3 }) }); await flush()
  expect(mixer.controls.guide.db).toBe(-4)
  expect(mixer.guideSaving).toBe(true)
  mixer.commitGuide(-4); await flush(); await flush()
  expect(mixer.controls.guide.db).toBe(-4)
  expect(mixer.guideSaving).toBe(false)
  expect(update.mock.calls.map((call: unknown[]) => call[1])).toEqual([
    { export_defaults: { guide_level_db: -3 } }, { export_defaults: { guide_level_db: -4 } }
  ])
})

it('저장 중이던 값으로 다시 돌아와도 응답 전에는 저장 완료로 취급하지 않는다', async () => {
  let finish!: (value: Song) => void
  const update = api.updateSong as ReturnType<typeof vi.fn>
  update.mockImplementationOnce(() => new Promise<Song>((resolve) => { finish = resolve }))
  await mount(); await flush()
  mixer.setTrack('guide', { db: -3 }); await flush(); mixer.commitGuide(-3); await flush()
  mixer.setTrack('guide', { db: -4 }); await flush()
  mixer.setTrack('guide', { db: -3 }); await flush(); mixer.commitGuide(-3); await flush()
  expect(mixer.guideSaving).toBe(true)
  expect(update).toHaveBeenCalledTimes(1)
  finish({ ...song, export_defaults: exportDefaults({ ...song.export_defaults, guide_level_db: -3 }) }); await flush()
  expect(mixer.guideSaving).toBe(false)
})

it('같은 값이 대기열에 다시 들어가도 마지막 응답만 곡 설정에 반영한다', async () => {
  let finish!: (value: Song) => void
  const update = api.updateSong as ReturnType<typeof vi.fn>
  update.mockImplementationOnce(() => new Promise<Song>((resolve) => { finish = resolve }))
  const saved = vi.fn(); onSaved = saved
  await mount(); await flush()
  for (const db of [-3, -4, -3]) { mixer.setTrack('guide', { db }); await flush(); mixer.commitGuide(db); await flush() }
  finish({ ...song, export_defaults: exportDefaults({ ...song.export_defaults, guide_level_db: -3 }) })
  for (let i = 0; i < 8; i += 1) await flush()
  expect(update).toHaveBeenCalledTimes(3)
  expect(saved).toHaveBeenCalledTimes(1)
  expect(mixer.guideSaving).toBe(false)
})

it('키 미리듣기는 재생하던 위치에서 시작하고 끝나면 그 위치에서 멈춘다', async () => {
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  mixer.seek(12); await flush()
  await mixer.playAll(); await flush()
  expect(latestPlaying).toBe(true)
  mixer.seek(15); await flush()
  await mixer.hearKey({ key: 2, gender: 'm2f' }); await flush()
  expect(api.previewKey).toHaveBeenCalledWith(song.id, { semitones: 2, gender: 'm2f', start: 15, duration: 20, mr_method: 'subtract', guide: false, guide_db: -6 }, expect.any(AbortSignal))
  const context = FakeContext.all[0]
  const source = context.sources.at(-1)!
  source.onended?.(); await flush()
  expect(latestPlaying).toBe(false)
  expect(latestPosition).toBeCloseTo(35)
  expect(mixer.preview).toBe('idle')
})

it('가이드와 키 요청이 겹쳐도 앞선 디코드가 끝난 뒤 다음 데이터를 받는다', async () => {
  const engine = new MixerEngine()
  const context = FakeContext.all[0]
  context.holdDecode = true
  const signal = new AbortController().signal
  const first = engine.loadTrack(api, song.id, 'guide', 'stems', signal)
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  expect(context.waitDecode).not.toBeNull()
  const second = engine.loadPreview(api, song.id, { semitones: 1, gender: null, start: 0, duration: 20, mr_method: 'stems', guide: true, guide_db: -6 }, signal)
  await Promise.resolve(); await Promise.resolve()
  expect(api.previewKey).not.toHaveBeenCalled()
  context.holdDecode = false; context.waitDecode?.()
  await first; await second
  expect(api.previewKey).toHaveBeenCalledOnce()
  expect(context.decodeMax).toBe(1)
  await engine.close()
})

it('반복 중 경계를 바꾸거나 다른 블록을 고르면 소스와 시계가 새 구간을 따른다', async () => {
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  await mixer.repeat(); await flush()
  const context = FakeContext.all[0]
  expect(latestRepeating).toBe(true)
  context.currentTime = 1.02
  expect(mixerClock.current.currentTime).toBeCloseTo(3)
  const oldSources = [...context.sources]
  activeBlock = { show: 2.5, hide: 4 }; harness!.rerender(); await flush()
  expect(oldSources.every((source) => source.loopStart === 2.5 && source.loopEnd === 4)).toBe(true)
  context.currentTime = 2.52
  expect(mixerClock.current.currentTime).toBeCloseTo(3)
  activeBlock = { show: 8, hide: 10 }; harness!.rerender(); await flush(); await vi.advanceTimersByTimeAsync(16); await flush()
  expect(latestPosition).toBe(8)
  expect(context.sources.at(-1)?.start.mock.calls[0]).toEqual([2.54, 8])
  context.currentTime = 4.84
  expect(mixerClock.current.currentTime).toBeCloseTo(8.3)
  mixer.seek(0); await flush()
  expect(latestPosition).toBe(8)
})

it('내보내기·만들기 시작에는 로드하지 않고 완료 후 결과가 바뀐 경우에만 다시 로드한다', async () => {
  currentSong = { ...song, playback_revision: 'original' }
  await mount(); await flush()
  const track = api.mixerTrack as ReturnType<typeof vi.fn>
  expect(track).toHaveBeenCalledTimes(2)
  for (const job of [{ job_id: 'e', kind: 'export' as const, status: 'running' as const }, null, { job_id: 'm', kind: 'make' as const, status: 'running' as const }]) {
    currentSong = { ...currentSong, job, last_job: null }; harness!.rerender(); await flush()
    expect(track).toHaveBeenCalledTimes(2)
    expect(FakeContext.all).toHaveLength(1)
  }
  currentSong = { ...currentSong, job: null }; harness!.rerender(); await flush()
  expect(FakeContext.all).toHaveLength(1)
  currentSong = { ...currentSong, job: { job_id: 'm2', kind: 'make', status: 'running' } }; harness!.rerender(); await flush()
  currentSong = { ...currentSong, playback_revision: 'new-during-make', status: { ...song.status, separation: 'stale' } }; harness!.rerender(); await flush()
  expect(FakeContext.all).toHaveLength(1)
  currentSong = { ...currentSong, job: null, playback_revision: 'new-after-make', status: song.status }; harness!.rerender()
  for (let i = 0; i < 8 && FakeContext.all.length < 2; i += 1) await flush()
  expect(FakeContext.all).toHaveLength(2)
  expect(FakeContext.all[0].closed).toBe(true)
})

it('믹서 로딩 재시도는 감소량을 다시 요청하거나 다른 오류를 지우지 않는다', async () => {
  ;(api.mixerTrack as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('load'))
  ;(api.previewPeak as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('peak'))
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  expect(mixer.errors.load).toBeTruthy(); expect(mixer.errors.peak).toBeTruthy()
  const peaks = (api.previewPeak as ReturnType<typeof vi.fn>).mock.calls.length
  mixer.retry('load'); await flush()
  for (let i = 0; i < 8 && mixer.load !== 'ready'; i += 1) await flush()
  await vi.advanceTimersByTimeAsync(500); await flush()
  expect(mixer.load).toBe('ready'); expect(mixer.errors.load).toBeNull()
  expect(mixer.errors.peak).toBeTruthy(); expect(api.previewPeak).toHaveBeenCalledTimes(peaks)
})

it('실패하거나 취소한 만들기라도 결과가 바뀌면 다시 올리고 분리가 없으면 버퍼를 놓는다', async () => {
  currentSong = { ...song, playback_revision: 'original' }
  await mount(); await flush()
  const failed = snapshot({ id: 'm', status: 'failed' })
  currentSong = { ...currentSong, job: { job_id: 'm', kind: 'make', status: 'running' } }; harness!.rerender(); await flush()
  currentSong = songOf({ ...currentSong, job: null, last_job: failed, playback_revision: 'changed' }); harness!.rerender()
  for (let i = 0; i < 8 && FakeContext.all.length < 2; i += 1) await flush()
  expect(FakeContext.all).toHaveLength(2); expect(FakeContext.all[0].closed).toBe(true)
  currentSong = { ...currentSong, job: { job_id: 'm2', kind: 'make', status: 'running' } }; harness!.rerender(); await flush()
  currentSong = songOf({ ...currentSong, job: null, last_job: { ...failed, status: 'cancelled' }, status: { ...song.status, separation: 'stale' } }); harness!.rerender(); await flush()
  expect(FakeContext.all[1].closed).toBe(true); expect(mixer.load).toBe('idle')
})

it('키 렌더 대기 중 일반 재생을 누르면 늦은 키 응답은 재생을 가로채지 않는다', async () => {
  let finish!: (value: { data: ArrayBuffer; gain: number }) => void
  ;(api.previewKey as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  const preview = mixer.hearKey({ key: 2, gender: null }); await flush()
  expect(mixer.preview).toBe('loading')
  const start = mixer.playAll(); await flush()
  finish({ data: bytes(3), gain: 1 }); await preview; await start; await flush()
  expect(mixer.preview).toBe('idle'); expect(latestPlaying).toBe(true)
  expect(FakeContext.all[0].sources.at(-1)?.buffer?.duration).toBe(100)
})

it('가이드가 꺼진 상태에서 dB만 바꾸면 감소량을 재요청하지 않는다', async () => {
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  expect(api.previewPeak).toHaveBeenCalledTimes(1)
  mixer.setTrack('guide', { db: -3 }); await flush(); await vi.advanceTimersByTimeAsync(600); await flush()
  expect(api.previewPeak).toHaveBeenCalledTimes(1)
  await mixer.toggleGuide(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  expect(api.previewPeak).toHaveBeenLastCalledWith(song.id, 'subtract', true, -3, expect.any(AbortSignal), 0)
  mixer.toggleMute('vocals'); mixer.toggleMute('mr'); mixer.toggleMute('original'); await flush(); await vi.advanceTimersByTimeAsync(500); await flush()
  expect(api.previewPeak).toHaveBeenCalledTimes(2)
})

it('켠 가이드만 키 미리듣기에 넣고 선택한 dB를 보내며, 음소거는 미리듣기에 영향을 주지 않는다', async () => {
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  mixer.setTrack('guide', { db: -3 }); mixer.toggleMute('mr'); await flush()
  for (const guide of [true, false]) {
    await mixer.toggleGuide(); await flush()
    await mixer.hearKey({ key: 2, gender: null }); await flush()
    expect(api.previewKey).toHaveBeenLastCalledWith(song.id, { semitones: 2, gender: null, start: 0, duration: 20, mr_method: 'subtract', guide, guide_db: -3 }, expect.any(AbortSignal))
    mixer.stopPreview(); await flush()
  }
})

it('오류별 다시 시도는 해당 요청만 재시도하고 다른 오류를 지우지 않는다', async () => {
  ;(api.previewPeak as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('peak'))
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  expect(mixer.errors.peak).toBeTruthy()
  ;(api.mixerTrack as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('guide'))
  await mixer.toggleGuide(); await flush(); expect(mixer.errors.guide).toBeTruthy()
  await mixer.toggleGuide(); await flush()
  expect(mixer.errors.guide).toBeNull(); expect(mixer.errors.peak).toBeTruthy()
  const trackCalls = (api.mixerTrack as ReturnType<typeof vi.fn>).mock.calls.length
  mixer.retry('peak'); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  expect(mixer.errors.peak).toBeNull()
  expect((api.mixerTrack as ReturnType<typeof vi.fn>).mock.calls.length).toBe(trackCalls)
  ;(api.previewKey as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('preview'))
  await mixer.hearKey({ key: 2, gender: null }); await flush()
  expect(mixer.errors.preview).toBeTruthy()
  mixer.retry('preview'); await flush()
  expect(mixer.errors.preview).toBeNull()
  expect(api.previewKey).toHaveBeenCalledTimes(1)
  expect((api.mixerTrack as ReturnType<typeof vi.fn>).mock.calls.length).toBe(trackCalls)
})

it.each([[-0.02, null], [-0.06, '내보내면 전체 -0.1 dB (원키 기준)']] as const)('내보내기 음량이 %d dB 바뀌면 반올림한 값이 0이 아닐 때만 알린다', async (reduction_db, shown) => {
  ;(api.previewPeak as ReturnType<typeof vi.fn>).mockResolvedValue({ reduction_db })
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  expect(mixer.reduction).toBe(reduction_db)
  const lines: string[] = []
  findElement(Mixer({ mixer, song: currentSong, compact: false, position: 0, duration: 100, keyOpen: false, onKeyOpenChange: () => {} }), (item) => { if (item.type === 'span' && typeof item.props.children === 'string' && item.props.children.startsWith('내보내')) lines.push(item.props.children); return false })
  expect(lines).toEqual(shown === null ? [] : [shown])
})

it('분리한 곡에는 내보내기 음량 계산 중을 띄우고 미분리 곡에는 띄우지 않는다', async () => {
  ;(api.previewPeak as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}))
  await mount(); await flush()
  let tree = Mixer({ mixer, song: currentSong, compact: false, position: 0, duration: 100, keyOpen: false, onKeyOpenChange: () => {} })
  expect(findElement(tree, (item) => item.props.children === '내보내기 음량 계산 중')).toBeDefined()
  currentSong = { ...song, status: { ...song.status, separation: 'none' } }; harness!.rerender(); await flush()
  tree = Mixer({ mixer, song: currentSong, compact: false, position: 0, duration: 100, keyOpen: false, onKeyOpenChange: () => {} })
  expect(findElement(tree, (item) => item.props.children === '내보내기 음량 계산 중')).toBeUndefined()
})

it('음원이 없으면 믹서 조작을 모두 끈다', async () => {
  await mount(); await flush()
  const controls = (target: Song) => findElement(Mixer({ mixer, song: target, compact: false, position: 0, duration: 100, keyOpen: false, onKeyOpenChange: () => {} }), (item) => item.type === 'fieldset')
  expect(controls(currentSong)?.props.disabled).toBe(false)
  expect(controls({ ...currentSong, source: null })?.props.disabled).toBe(true)
})

it('블록 선택이 사라지면 일반 재생을 계속한다', async () => {
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  await mixer.repeat(); await flush()
  const context = FakeContext.all[0]
  context.currentTime = 1.02
  activeBlock = undefined; harness!.rerender(); await flush()
  expect(latestRepeating).toBe(false); expect(latestPlaying).toBe(true)
  expect(context.sources.at(-1)?.loop).toBe(false)
  context.currentTime = 4.02; expect(mixerClock.current.currentTime).toBeCloseTo(6)
})

it('곡 끝을 넘는 반복 구간을 곡 끝으로 자른다', async () => {
  activeBlock = { show: 98, hide: 105 }
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  await mixer.repeat(); await flush()
  const context = FakeContext.all[0]
  expect(context.sources.at(-1)?.loopEnd).toBe(100)
  context.currentTime = 2.52; expect(mixerClock.current.currentTime).toBeCloseTo(98.5)
})

describe('보컬·MR·원곡 음소거', () => {
  const ready = async () => { await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush() }
  const requested = () => (api.mixerTrack as ReturnType<typeof vi.fn>).mock.calls.map((call: unknown[]) => call[1])
  const heard = () => {
    const context = FakeContext.all.at(-1)!
    const value = (node: FakeGain) => node.gain.value * (node.connect.mock.calls[0][0] === context.destination ? 1 : context.gains[0].gain.value)
    const [, mr, vocals, third] = context.gains
    return { mr: value(mr), vocals: value(vocals), original: third ? value(third) : 0 }
  }
  const master = 10 ** (-3 / 20)
  const toggle = (name: LaneName) => laneMutes(mixer).onToggle(name)
  const hold = () => {
    const held: { signal?: AbortSignal; release: () => void; fail: () => void } = { release: () => {}, fail: () => {} }
    ;(api.mixerTrack as ReturnType<typeof vi.fn>).mockImplementationOnce((_id: string, _name: string, _method: string, signal: AbortSignal) => new Promise((resolve, reject) => { held.signal = signal; held.release = () => resolve({ data: bytes(1), gain: 1.2 }); held.fail = () => reject(new Error('원곡')) }))
    return held
  }

  it('처음에는 보컬과 MR만 들리고 원곡은 받지도 않는다', async () => {
    await ready()
    expect(laneMutes(mixer).muted).toEqual({ vocals: false, mr: false, original: true })
    expect(requested()).toEqual(['mr', 'vocals'])
  })
  it('보컬·MR 음소거는 음량을 그대로 둔 채 그 소리만 끄고 켠다', async () => {
    await ready(); await mixer.playAll(); await flush()
    const sources = [...FakeContext.all[0].sources]
    mixer.setTrack('vocals', { db: 6 }); await flush()
    const loud = heard().vocals
    toggle('vocals'); await flush()
    expect(heard()).toEqual({ mr: expect.closeTo(1.5 * master), vocals: 0, original: 0 })
    expect(mixer.controls.vocals.db).toBe(6)
    toggle('mr'); toggle('vocals'); await flush()
    expect(heard()).toEqual({ mr: 0, vocals: loud, original: 0 })
    expect(FakeContext.all[0].sources).toEqual(sources); expect(sources.every((source) => !source.stop.mock.calls.length)).toBe(true)
  })
  it('재생 중 원곡을 켜면 MR·보컬과 같은 표본 위치에 합류하고, 다시 켤 때는 또 받지 않는다', async () => {
    await ready(); mixer.seek(10); await mixer.playAll(); await flush()
    const context = FakeContext.all[0]
    context.currentTime = 3.02
    toggle('original'); await flush(); await flush()
    expect(laneMutes(mixer).muted.original).toBe(false)
    const [mr, , joined] = context.sources.map((source) => source.start.mock.calls[0] as [number, number])
    expect(joined[0]).toBeGreaterThan(3.02)
    expect(joined[1] - joined[0]).toBeCloseTo(mr[1] - mr[0], 9)
    expect(context.sources[0].stop).not.toHaveBeenCalled(); expect(latestPlaying).toBe(true)
    toggle('original'); await flush()
    expect(heard().original).toBe(0)
    toggle('original'); await flush()
    expect(heard().original).toBeGreaterThan(0); expect(requested()).toEqual(['mr', 'vocals', 'original'])
  })
  it('원곡만 켜면 원곡 크기 그대로, 믹스와 함께 켜면 둘 다 반으로 줄여 합이 넘치지 않는다', async () => {
    await ready()
    toggle('original'); await flush(); await flush()
    expect(heard()).toEqual({ mr: expect.closeTo(0.75 * master), vocals: expect.closeTo(master), original: expect.closeTo(0.6) })
    toggle('vocals'); toggle('mr'); await flush()
    expect(heard()).toEqual({ mr: 0, vocals: 0, original: expect.closeTo(1.2) })
    toggle('original'); toggle('vocals'); toggle('mr'); await flush()
    expect(heard()).toEqual({ mr: expect.closeTo(1.5 * master), vocals: expect.closeTo(2 * master), original: 0 })
  })
  it('가이드만 들리는 중에 원곡을 켜도 둘 다 반으로 줄인다', async () => {
    await ready(); await mixer.toggleGuide(); await flush()
    toggle('vocals'); toggle('mr'); await flush()
    expect(FakeContext.all[0].gains[0].gain.value).toBeCloseTo(master)
    toggle('original'); await flush(); await flush()
    expect(FakeContext.all[0].gains[0].gain.value).toBeCloseTo(master / 2)
    expect(FakeContext.all[0].gains.at(-1)!.gain.value).toBeCloseTo(0.6)
  })
  it('원곡을 불러오는 동안에도 버튼이 열려 있고, 다시 누르면 취소되어 늦게 온 원곡을 올리지 않는다', async () => {
    await ready(); await mixer.playAll(); await flush()
    const late = hold()
    toggle('original'); await flush()
    expect(laneMutes(mixer)).toMatchObject({ muted: { original: false }, reason: null }); expect(mixer.originalLoading).toBe(true)
    toggle('original'); await flush()
    expect(late.signal?.aborted).toBe(true); expect(mixer.originalLoading).toBe(false)
    late.release(); await flush(); await flush()
    expect(FakeContext.all[0].sources).toHaveLength(2); expect(laneMutes(mixer).muted.original).toBe(true); expect(mixer.errors.original).toBeNull()
  })
  it('원곡을 못 불러오면 음소거로 돌아가고 다시 시도할 수 있다', async () => {
    await ready()
    const broken = hold()
    toggle('original'); await flush(); broken.fail(); await flush(); await flush()
    expect(mixer.errors.original).toBeTruthy(); expect(laneMutes(mixer).muted.original).toBe(true)
    mixer.retry('original'); await flush(); await flush()
    expect(mixer.errors.original).toBeNull(); expect(heard().original).toBeGreaterThan(0)
  })
  it('키를 만드는 중에도 원곡은 기다리지 않고 바로 들린다', async () => {
    await ready()
    const key = hold()
    mixer.makeKey({ key: 3, gender: null }); await flush()
    toggle('original'); await flush(); await flush()
    expect(mixer.keyLoading).toBe(3); expect(heard().original).toBeGreaterThan(0)
    key.release()
    for (let i = 0; i < 8 && mixer.playKey !== 3; i += 1) await flush()
    expect(mixer.playKey).toBe(3); expect(heard().original).toBeGreaterThan(0)
  })
  it('원곡만 듣던 중 결과가 새로 만들어지면 원곡을 다시 불러와 이어 듣는다', async () => {
    await ready()
    toggle('original'); toggle('vocals'); toggle('mr'); await flush(); await flush()
    currentSong = { ...song, playback_revision: 'next' }; harness!.rerender()
    for (let i = 0; i < 12 && (FakeContext.all.length < 2 || mixer.load !== 'ready' || mixer.originalLoading); i += 1) await flush()
    expect(FakeContext.all).toHaveLength(2)
    expect(laneMutes(mixer).muted).toEqual({ vocals: true, mr: true, original: false })
    expect(heard()).toEqual({ mr: 0, vocals: 0, original: expect.closeTo(1.2) })
  })
  it('편집기를 떠났다 오면 보컬·MR만 켜진 처음 상태로 돌아간다', async () => {
    await ready()
    toggle('original'); toggle('vocals'); await flush(); await flush()
    visible = false; harness!.rerender(); await flush()
    visible = true; harness!.rerender(); await flush(); await flush()
    expect(laneMutes(mixer).muted).toEqual({ vocals: false, mr: false, original: true })
  })
  it('믹서가 준비되기 전과 키 미리듣기 중에는 세 버튼을 이유와 함께 잠근다', async () => {
    const reason = (patch: Partial<typeof mixer>) => laneMutes({ ...mixer, ...patch }).reason
    await ready()
    expect(reason({ load: '2/2' })).toBe('믹서가 준비되면 쓸 수 있습니다.')
    expect(reason({ preview: 'playing' })).toBe('미리 듣는 중에는 바꿀 수 없습니다.')
  })
})

it('가이드 슬라이더의 종료 이벤트가 없어도 디바운스 저장이 끝난다', async () => {
  await mount(); await flush()
  mixer.setTrack('guide', { db: -4 }); await flush(); await vi.advanceTimersByTimeAsync(300)
  mixer.setTrack('guide', { db: -3 }); await flush(); await vi.advanceTimersByTimeAsync(599); await flush()
  expect(api.updateSong).not.toHaveBeenCalled(); expect(mixer.guideSaving).toBe(true)
  await vi.advanceTimersByTimeAsync(1); await flush(); await flush()
  expect(api.updateSong).toHaveBeenCalledOnce()
  expect(api.updateSong).toHaveBeenCalledWith(song.id, { export_defaults: { guide_level_db: -3 } })
  expect(mixer.guideSaving).toBe(false)
})

it('키 미리듣기는 키별 감소를 적용하고 키 0 마스터를 거치지 않는다', async () => {
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  await mixer.hearKey({ key: 2, gender: null }); await flush()
  const context = FakeContext.all[0]
  expect(context.gains[0].gain.value).toBeCloseTo(10 ** (-3 / 20))
  const previewGain = context.gains.at(-1)!
  expect(previewGain.gain.value).toBeCloseTo(2.5 * 10 ** (-1 / 20))
  expect(previewGain.connect).toHaveBeenCalledWith(context.destination)
})

it('만들기 중 분리가 준비 상태여도 결과 변경은 끝날 때까지 올리지 않는다', async () => {
  currentSong = { ...song, playback_revision: 'stem-1', guide_playback_revision: 'note-1' }
  await mount(); await flush()
  const track = api.mixerTrack as ReturnType<typeof vi.fn>
  expect(track).toHaveBeenCalledTimes(2)
  currentSong = { ...currentSong, job: { job_id: 'm', kind: 'make', status: 'running' } }; harness!.rerender(); await flush()
  currentSong = { ...currentSong, playback_revision: 'stem-2', guide_playback_revision: 'note-2' }; harness!.rerender(); await flush()
  currentSong = { ...currentSong, playback_revision: 'stem-3' }; harness!.rerender(); await flush()
  expect(currentSong.status.separation).toBe('ready')
  expect(FakeContext.all).toHaveLength(1); expect(track).toHaveBeenCalledTimes(2)
  currentSong = { ...currentSong, job: null }; harness!.rerender()
  for (let i = 0; i < 8 && track.mock.calls.length < 4; i += 1) await flush()
  expect(FakeContext.all).toHaveLength(2); expect(track).toHaveBeenCalledTimes(4)
  expect(FakeContext.all[0].closed).toBe(true)
})

it('음표만 바뀌면 MR·보컬은 계속 재생하고 가이드만 현재 시계에 맞춰 교체한다', async () => {
  currentSong = { ...song, playback_revision: 'stem-1', guide_playback_revision: 'note-1' }
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  await mixer.toggleGuide(); await flush(); await mixer.playAll(); await flush()
  const context = FakeContext.all[0]
  expect(context.sources).toHaveLength(3)
  const [mr, vocals, guide] = context.sources
  context.currentTime = 1.02
  const before = mixerClock.current.currentTime
  currentSong = { ...currentSong, guide_playback_revision: 'note-2' }; harness!.rerender()
  for (let i = 0; i < 8 && context.sources.length < 4; i += 1) await flush()
  expect(FakeContext.all).toHaveLength(1); expect(context.closed).toBe(false)
  expect(mr.stop).not.toHaveBeenCalled(); expect(vocals.stop).not.toHaveBeenCalled()
  expect(guide.stop).toHaveBeenCalledOnce(); expect(latestPlaying).toBe(true)
  const replacement = context.sources.at(-1)!
  const [when, at] = replacement.start.mock.calls[0] as [number, number]
  expect(at - (when - context.currentTime)).toBeCloseTo(before)
  expect(mixerClock.current.currentTime).toBeCloseTo(before)
  expect((api.mixerTrack as ReturnType<typeof vi.fn>).mock.calls.map((call: unknown[]) => call[1])).toEqual(['mr', 'vocals', 'guide', 'guide'])
})

it('가이드가 꺼져 있으면 음표가 바뀌어도 켤 때까지 새 가이드를 요청하지 않는다', async () => {
  currentSong = { ...song, playback_revision: 'stem-1', guide_playback_revision: 'note-1' }
  await mount(); await flush()
  for (let i = 0; i < 8 && mixer.load !== 'ready'; i += 1) await flush()
  await mixer.toggleGuide(); await flush()
  await mixer.toggleGuide(); await flush()
  currentSong = { ...currentSong, guide_playback_revision: 'note-2' }; harness!.rerender(); await flush()
  const track = api.mixerTrack as ReturnType<typeof vi.fn>
  expect(track.mock.calls.map((call: unknown[]) => call[1])).toEqual(['mr', 'vocals', 'guide'])
  await mixer.toggleGuide(); await flush()
  expect(track.mock.calls.map((call: unknown[]) => call[1])).toEqual(['mr', 'vocals', 'guide', 'guide'])
})

it('음표 변경 후 가이드 로드가 실패하면 MR·보컬 재생을 유지하며 가이드만 재시도한다', async () => {
  currentSong = { ...song, playback_revision: 'stem-1', guide_playback_revision: 'note-1' }
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  await mixer.toggleGuide(); await flush(); await mixer.playAll(); await flush()
  const track = api.mixerTrack as ReturnType<typeof vi.fn>
  track.mockRejectedValueOnce(new Error('guide'))
  currentSong = { ...currentSong, guide_playback_revision: 'note-2' }; harness!.rerender()
  for (let i = 0; i < 8 && !mixer.errors.guide; i += 1) await flush()
  expect(mixer.errors.guide).toBeTruthy(); expect(latestPlaying).toBe(true)
  expect(mixer.controls.guide.enabled).toBe(true)
  mixer.retry('guide')
  for (let i = 0; i < 8 && mixer.errors.guide; i += 1) await flush()
  expect(mixer.errors.guide).toBeNull(); expect(mixer.controls.guide.enabled).toBe(true)
  expect(latestPlaying).toBe(true); expect(FakeContext.all).toHaveLength(1)
  expect(track.mock.calls.map((call: unknown[]) => call[1])).toEqual(['mr', 'vocals', 'guide', 'guide', 'guide'])
})

it('재생 중 가이드를 켤 때 MR·보컬을 멈추지 않고 현재 위치에 합류한다', async () => {
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  await mixer.playAll(); await flush()
  const context = FakeContext.all[0]
  const [mr, vocals] = context.sources
  context.currentTime = 2.02
  await mixer.toggleGuide(); await flush()
  expect(mr.stop).not.toHaveBeenCalled(); expect(vocals.stop).not.toHaveBeenCalled()
  const [when, at] = context.sources.at(-1)!.start.mock.calls[0] as [number, number]
  expect(at - (when - context.currentTime)).toBeCloseTo(2)
  expect(latestPlaying).toBe(true)
})

it('음표가 사라지면 가이드만 비우고 MR·보컬 재생을 유지한다', async () => {
  currentSong = { ...song, playback_revision: 'stem-1', guide_playback_revision: 'note-1' }
  await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush()
  await mixer.toggleGuide(); await flush(); await mixer.playAll(); await flush()
  const context = FakeContext.all[0]
  const [mr, vocals, guide] = context.sources
  currentSong = { ...currentSong, guide_playback_revision: null, status: { ...song.status, notes: 'stale' } }; harness!.rerender(); await flush()
  expect(mr.stop).not.toHaveBeenCalled(); expect(vocals.stop).not.toHaveBeenCalled()
  expect(guide.stop).toHaveBeenCalledOnce(); expect(mixer.controls.guide.enabled).toBe(false)
  expect(latestPlaying).toBe(true); expect(context.closed).toBe(false)
})

describe('탐색 바 끌기', () => {
  async function ready() { await mount(); await flush(); await vi.advanceTimersByTimeAsync(250); await flush() }
  it('끌기 시작에 소리를 멈추고 끄는 동안 소스를 다시 시작하지 않으며 놓으면 그 위치에서 이어 재생한다', async () => {
    await ready()
    mixer.seek(10); await flush()
    await mixer.playAll(); await flush()
    const context = FakeContext.all[0]
    const playingSources = [...context.sources]
    expect(latestPlaying).toBe(true)
    mixer.beginScrub(); await flush()
    expect(latestPlaying).toBe(false)
    expect(playingSources.every((source) => source.stop.mock.calls.length > 0)).toBe(true)
    const count = context.sources.length
    mixer.scrubTo(30); await flush()
    expect(latestPosition).toBe(30); expect(mixerClock.current.currentTime).toBe(30)
    mixer.scrubTo(45); await flush()
    expect(latestPosition).toBe(45); expect(mixerClock.current.currentTime).toBe(45)
    expect(context.sources.length).toBe(count)
    await mixer.endScrub(40); await flush()
    expect(latestPlaying).toBe(true); expect(latestPosition).toBe(40)
    expect(context.sources.length).toBe(count + 2)
    expect(context.sources.at(-1)?.start.mock.calls[0][1]).toBe(40)
  })
  it('멈춘 상태에서 끌면 위치만 옮기고 재생하지 않는다', async () => {
    await ready()
    const context = FakeContext.all[0]
    mixer.beginScrub(); mixer.scrubTo(20); await flush()
    await mixer.endScrub(22); await flush()
    expect(latestPlaying).toBe(false); expect(latestPosition).toBe(22); expect(mixerClock.current.currentTime).toBe(22)
    expect(context.sources).toHaveLength(0)
  })
  it('블록 반복 중 범위 밖에서 놓으면 블록 시작으로 맞추고 반복을 유지한다', async () => {
    await ready()
    await mixer.repeat(); await flush()
    mixer.beginScrub(); await flush()
    mixer.scrubTo(50); await flush()
    expect(latestPosition).toBe(50)
    await mixer.endScrub(50); await flush()
    expect(latestRepeating).toBe(true); expect(latestPlaying).toBe(true); expect(latestPosition).toBe(2)
    const source = FakeContext.all[0].sources.at(-1)!
    expect(source.start.mock.calls[0][1]).toBe(2); expect(source.loopStart).toBe(2); expect(source.loopEnd).toBe(5)
    mixer.beginScrub(); mixer.scrubTo(3.5); await flush()
    await mixer.endScrub(3.5); await flush()
    expect(latestPosition).toBe(3.5); expect(FakeContext.all[0].sources.at(-1)?.start.mock.calls[0][1]).toBe(3.5)
  })
  it('키 미리듣기 중 끌면 미리듣기를 끝내고 놓아도 다시 재생하지 않는다', async () => {
    await ready()
    await mixer.hearKey({ key: 2, gender: null }); await flush()
    expect(mixer.preview).toBe('playing'); expect(latestPlaying).toBe(true)
    mixer.beginScrub(); await flush()
    expect(mixer.preview).toBe('idle'); expect(latestPlaying).toBe(false)
    mixer.scrubTo(50); await flush()
    await mixer.endScrub(50); await flush()
    expect(latestPlaying).toBe(false); expect(latestPosition).toBe(50); expect(mixerClock.current.currentTime).toBe(50)
  })
  it('놓은 직후 이어 재생이 시작되기 전에 다시 끌면 새 끌기 동안 소리를 내지 않고 놓으면 이어 재생한다', async () => {
    await ready()
    await mixer.playAll(); await flush()
    mixer.beginScrub(); mixer.scrubTo(30); await flush()
    const resumed = mixer.endScrub(30); mixer.beginScrub()
    await resumed; await flush()
    mixer.scrubTo(50); await flush()
    const context = FakeContext.all[0]
    expect(latestPlaying).toBe(false); expect(mixerClock.current.currentTime).toBe(50)
    expect(context.sources.every((source) => source.start.mock.calls.length === 0 || source.stop.mock.calls.length > 0)).toBe(true)
    await mixer.endScrub(50); await flush()
    expect(latestPlaying).toBe(true); expect(context.sources.at(-1)?.start.mock.calls[0][1]).toBe(50)
  })
  it('이어 재생이 겹쳐 앞선 것이 먼저 끝나도 다음 끌기 동안 소리를 내지 않는다', async () => {
    await ready()
    await mixer.playAll(); await flush()
    const context = FakeContext.all[0]
    mixer.beginScrub(); mixer.scrubTo(30); await flush()
    FakeContext.hold = true; FakeContext.pending = []
    try {
      void mixer.endScrub(30); mixer.beginScrub()
      void mixer.endScrub(40); await flush()
      expect(FakeContext.pending).toHaveLength(2)
      FakeContext.pending[0](); await flush()
      mixer.beginScrub()
      const started = context.sources.length
      FakeContext.pending[1](); await flush()
      mixer.scrubTo(50); await flush()
      expect(context.sources.length).toBe(started); expect(latestPlaying).toBe(false)
    } finally { FakeContext.hold = false; FakeContext.pending = [] }
    await mixer.endScrub(50); await flush()
    expect(latestPlaying).toBe(true); expect(context.sources.at(-1)?.start.mock.calls[0][1]).toBe(50)
  })
  it('끄는 중이 아니면 scrubTo는 지금 seek와 같다', async () => {
    await ready()
    await mixer.playAll(); await flush()
    mixer.scrubTo(12); await flush()
    expect(latestPlaying).toBe(true); expect(FakeContext.all[0].sources.at(-1)?.start.mock.calls[0][1]).toBe(12)
  })
})

describe('가이드 켜기·키를 편집본 설정으로 저장', () => {
  const ready = async () => { await mount(); for (let i = 0; i < 8 && mixer.load !== 'ready'; i += 1) await flush() }
  const bodies = () => (api.updateSong as ReturnType<typeof vi.fn>).mock.calls.map((call: unknown[]) => call[1])

  it('가이드를 켜고 끄면 곡 설정에 바로 저장한다', async () => {
    await ready()
    await mixer.toggleGuide(); await flush(); await flush()
    expect(mixer.controls.guide.enabled).toBe(true)
    await mixer.toggleGuide(); await flush(); await flush()
    expect(bodies()).toEqual([{ export_defaults: { guide: true } }, { export_defaults: { guide: false } }])
  })

  it('만든 키로 바뀐 뒤에만 그 키와 남녀 전환을 믹서 키로 저장하고(목록 병합은 서버) 범위를 넘으면 바꾸지 않는다', async () => {
    await ready()
    mixer.makeKey({ key: 3, gender: null }); await flush()
    for (let i = 0; i < 8 && mixer.playKey !== 3; i += 1) await flush()
    mixer.makeKey({ key: 3, gender: 'm2f' })
    for (let i = 0; i < 8 && mixer.playKey !== 8; i += 1) await flush()
    await flush()
    expect(bodies()).toEqual([{ mixer_key: { key: 3, gender: null } }, { mixer_key: { key: 3, gender: 'm2f' } }])
    mixer.makeKey({ key: 10, gender: 'm2f' }); await flush(); await flush()
    expect(mixer.keyLoading).toBeNull(); expect(mixer.playKey).toBe(8)
    expect(mixer.key).toBe(3); expect(bodies()).toHaveLength(2)
  })

  it('키를 만드는 동안과 실패·취소 때는 저장하지 않고, 다시 시도해 만들면 저장한다', async () => {
    await ready()
    const track = vi.mocked(api.mixerTrack)
    const original = track.getMockImplementation()!
    let release: () => void = () => {}
    track.mockImplementation(async (...args) => { await new Promise<void>((resolve) => { release = resolve }); return original(...args) })
    mixer.makeKey({ key: 3, gender: null }); await flush(); await flush()
    expect(mixer.keyLoading).toBe(3); expect(mixer.key).toBe(0); expect(bodies()).toEqual([])
    mixer.cancelKey(); await flush(); release(); await flush(); await flush()
    expect(mixer.keyLoading).toBeNull(); expect(mixer.playKey).toBe(0); expect(mixer.key).toBe(0); expect(bodies()).toEqual([])
    track.mockImplementation(async () => { throw new Error('만들기 실패') })
    mixer.makeKey({ key: 4, gender: 'f2m' })
    for (let i = 0; i < 8 && !mixer.errors.key; i += 1) await flush()
    expect(mixer.errors.key).toBeTruthy(); expect(mixer.key).toBe(0); expect(bodies()).toEqual([])
    track.mockImplementation(original)
    mixer.retry('key')
    for (let i = 0; i < 8 && mixer.playKey !== -1; i += 1) await flush()
    await flush()
    expect(mixer.errors.key).toBeNull(); expect(bodies()).toEqual([{ mixer_key: { key: 4, gender: 'f2m' } }])
  })

  it('만든 키를 고르면 보이는 이름 그대로 남녀 전환 없이 저장한다', async () => {
    currentSong = { ...song, export_defaults: exportDefaults({ ...song.export_defaults, variants: [{ key: 0, gender: 'm2f' }] }) }
    await ready()
    for (const key of [2, 0]) {
      mixer.chooseReadyKey(key)
      for (let i = 0; i < 8 && mixer.playKey !== key; i += 1) await flush()
      await flush()
      expect(bodies().at(-1)).toEqual({ mixer_key: { key, gender: null } })
    }
  })

  it('재생 중인 키를 다시 고르면 저장된 남녀 전환을 지우지 않고, 저장된 키와 다르면 저장한다', async () => {
    ;(api as unknown as { playbackKeys: () => Promise<{ semitones: number[] }> }).playbackKeys = async () => ({ semitones: [0, 5] })
    currentSong = { ...song, export_defaults: exportDefaults({ ...song.export_defaults, variants: [{ key: 0, gender: 'm2f' }] }) }
    await ready()
    for (let i = 0; i < 8 && mixer.playKey !== 5; i += 1) await flush()
    mixer.chooseReadyKey(5); await flush(); await flush()
    expect(bodies()).toEqual([]); expect(mixer.gender).toBe('m2f')
    currentSong = { ...currentSong, export_defaults: exportDefaults({ ...song.export_defaults, variants: [{ key: 2, gender: null }] }) }
    harness!.rerender(); await flush()
    expect(mixer.key).toBe(2); expect(mixer.playKey).toBe(5)
    mixer.chooseReadyKey(5); await flush(); await flush()
    expect(bodies()).toEqual([{ mixer_key: { key: 5, gender: null } }])
  })

  it('고른 키를 만드는 중에 앞서 저장한 키의 응답이 와도 고른 키로 바꾼다', async () => {
    const held: Array<() => void> = []
    ;(api.updateSong as ReturnType<typeof vi.fn>).mockImplementation((_id: string, body: { mixer_key: { key: number; gender: null } }) => new Promise<Song>((resolve) => { held.push(() => resolve({ ...song, export_defaults: exportDefaults({ ...song.export_defaults, variants: [body.mixer_key] }) })) }))
    ;(api as unknown as { playbackKeys: () => Promise<{ semitones: number[] }> }).playbackKeys = async () => ({ semitones: [0, 3] })
    onSaved = (value) => { currentSong = value; harness!.rerender() }
    await ready()
    mixer.makeKey({ key: 3, gender: null })
    for (let i = 0; i < 8 && mixer.playKey !== 3; i += 1) await flush()
    const track = vi.mocked(api.mixerTrack)
    const original = track.getMockImplementation()!
    const releases: Array<() => void> = []
    track.mockImplementation(async (...args) => { await new Promise<void>((resolve) => { releases.push(resolve) }); return original(...args) })
    mixer.makeKey({ key: 5, gender: null }); await flush()
    held.shift()!(); for (let i = 0; i < 4; i += 1) await flush()
    expect(mixer.keyLoading).toBe(5)
    for (let i = 0; i < 12 && mixer.playKey !== 5; i += 1) { releases.splice(0).forEach((release) => release()); await flush() }
    expect(mixer.playKey).toBe(5)
  })

  it('재생 중 키를 바꾸면 이전 소리를 새 키가 시작하는 순간까지 이어 빈틈이 없다', async () => {
    await ready(); await vi.advanceTimersByTimeAsync(250); await flush(); await mixer.playAll(); await flush()
    const context = FakeContext.all[0]
    const [mr, vocals] = context.sources
    context.currentTime = 2.02
    mixer.makeKey({ key: 3, gender: null })
    for (let i = 0; i < 8 && mixer.playKey !== 3; i += 1) await flush()
    const [nextMr, nextVocals] = context.sources.slice(-2)
    const [when] = nextMr.start.mock.calls[0] as [number, number]
    expect(when).toBeGreaterThan(2.02)
    expect(nextVocals.start.mock.calls[0]).toEqual(nextMr.start.mock.calls[0])
    for (const previous of [mr, vocals]) { expect(previous.stop.mock.calls).toEqual([[when]]); expect(previous.disconnect).not.toHaveBeenCalled(); previous.onended!(); expect(previous.disconnect).toHaveBeenCalledOnce() }
    expect(latestPlaying).toBe(true)
  })

  it('키를 바꾼 직후 멈추면 물러나던 이전 소리도 바로 멈춘다', async () => {
    await ready(); await vi.advanceTimersByTimeAsync(250); await flush(); await mixer.playAll(); await flush()
    const previous = FakeContext.all[0].sources.slice()
    mixer.makeKey({ key: 3, gender: null })
    for (let i = 0; i < 8 && mixer.playKey !== 3; i += 1) await flush()
    mixer.pause(); await flush()
    for (const source of previous) { expect(source.stop.mock.calls.at(-1)).toEqual([]); expect(source.disconnect).toHaveBeenCalled() }
  })

  it('재생 키와 반음 합이 같은 조합은 다시 만들지 않고 저장만 바꾼다', async () => {
    await ready()
    mixer.makeKey({ key: 5, gender: null })
    for (let i = 0; i < 8 && mixer.playKey !== 5; i += 1) await flush()
    const calls = (api.mixerTrack as ReturnType<typeof vi.fn>).mock.calls.length
    mixer.makeKey({ key: 0, gender: 'm2f' }); await flush(); await flush()
    expect(mixer.playKey).toBe(5); expect(mixer.keyLoading).toBeNull()
    expect((api.mixerTrack as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(calls)
    expect(bodies().at(-1)).toEqual({ mixer_key: { key: 0, gender: 'm2f' } })
  })

  it('저장된 가이드 켜기·키로 시작하고 편집기를 다시 열어도 저장된 값으로 돌아온다', async () => {
    currentSong = { ...song, export_defaults: exportDefaults({ ...song.export_defaults, guide: true, variants: [{ key: -2, gender: 'f2m' }] }) }
    await ready(); await flush()
    expect(mixer.controls.guide.enabled).toBe(true)
    expect(mixer.key).toBe(-2); expect(mixer.gender).toBe('f2m')
    expect((api.mixerTrack as ReturnType<typeof vi.fn>).mock.calls.map((call: unknown[]) => call[1])).toContain('guide')
    visible = false; harness!.rerender(); await flush()
    visible = true; harness!.rerender(); await flush()
    expect(mixer.controls.guide).toMatchObject({ enabled: true })
    expect(api.updateSong).not.toHaveBeenCalled()
  })

  it('다른 곳에서 저장된 값은 반영하되 내 저장이 끝나기 전 응답으로 되돌리지 않는다', async () => {
    const held: Array<() => void> = []
    let server: Song = song
    const update = api.updateSong as ReturnType<typeof vi.fn>
    update.mockImplementation((_id: string, body: { export_defaults?: object; mixer_key?: { key: number; gender: null } }) => new Promise<Song>((resolve) => {
      held.push(() => { server = { ...server, export_defaults: exportDefaults({ ...server.export_defaults, ...body.export_defaults, ...(body.mixer_key ? { variants: [body.mixer_key] } : {}) }) }; resolve(server) })
    }))
    onSaved = (value) => { currentSong = value; harness!.rerender() }
    await ready()
    mixer.makeKey({ key: 1, gender: null })
    for (let i = 0; i < 8 && mixer.playKey !== 1; i += 1) await flush()
    mixer.setTrack('guide', { db: -3 }); await flush(); mixer.commitGuide(-3); await flush()
    mixer.makeKey({ key: 2, gender: null })
    for (let i = 0; i < 8 && mixer.playKey !== 2; i += 1) await flush()
    held.shift()!(); for (let i = 0; i < 4; i += 1) await flush()
    held.shift()!(); for (let i = 0; i < 4; i += 1) await flush()
    expect(currentSong.export_defaults?.variants?.[0]?.key).toBe(1)
    expect(mixer.key).toBe(2)
    held.shift()!(); for (let i = 0; i < 4; i += 1) await flush()
    expect(mixer.key).toBe(2); expect(mixer.guideSaving).toBe(false)
    expect(currentSong.export_defaults?.variants?.[0]?.key).toBe(2)
    currentSong = { ...currentSong, export_defaults: exportDefaults({ ...currentSong.export_defaults, guide: true, variants: [{ key: -4, gender: null }] }) }
    harness!.rerender(); await flush()
    expect(mixer.key).toBe(-4); expect(mixer.controls.guide.enabled).toBe(true)
  })

  it('저장에 실패한 항목은 다른 항목이 저장돼도 실패로 남아 다시 시도할 수 있다', async () => {
    const update = api.updateSong as ReturnType<typeof vi.fn>
    update.mockRejectedValueOnce(new Error('guide'))
    await ready()
    await mixer.toggleGuide(); await flush(); await flush()
    expect(mixer.errors.mixerSave).toBeTruthy()
    mixer.makeKey({ key: 1, gender: null })
    for (let i = 0; i < 8 && mixer.playKey !== 1; i += 1) await flush()
    await flush()
    expect(mixer.errors.mixerSave).toBeTruthy()
    mixer.setTrack('guide', { db: -3 }); await flush(); mixer.commitGuide(-3); await flush(); await flush()
    expect(mixer.errors.mixerSave).toBeTruthy()
    mixer.retry('mixerSave'); await flush(); await flush()
    expect(mixer.errors.mixerSave).toBeNull()
    expect(bodies()).toEqual([
      { export_defaults: { guide: true } }, { mixer_key: { key: 1, gender: null } },
      { export_defaults: { guide_level_db: -3 } }, { export_defaults: { guide: true } }
    ])
  })

  it('꺼진 가이드는 음량을 막고 켜면 푼다', async () => {
    await ready()
    const render = () => Mixer({ mixer, song: currentSong, compact: false, position: 0, duration: 100, keyOpen: false, onKeyOpenChange: () => {} })
    const find = (label: string) => findElement(render(), (item) => item.props['aria-label'] === label)!
    expect(find('가이드 음량').props.disabled).toBe(true)
    expect(find('가이드').props.checked).toBe(false)
    expect(JSON.stringify(render())).not.toContain('분리 모델과 따로 켜요')
    await mixer.toggleGuide(); await flush(); await flush()
    expect(find('가이드 음량').props.disabled).toBe(false)
    expect(find('가이드').props.checked).toBe(true)
    expect(JSON.stringify(render())).not.toContain('분리 모델과 따로 켜요')
  })
})

describe('편집기 안 키 변환', () => {
  async function ready() {
    await mount()
    for (let i = 0; i < 8 && mixer.load !== 'ready'; i += 1) await flush()
    expect(mixer.load).toBe('ready')
  }
  it('곡 전체를 고른 키로 바꿔 MR·보컬을 한 번에 교체하고 음량 계산도 그 키로 한다', async () => {
    const keys = vi.fn(async () => ({ semitones: [] as number[] }))
    ;(api as unknown as { playbackKeys: typeof keys }).playbackKeys = keys
    await ready()
    const track = api.mixerTrack as ReturnType<typeof vi.fn>
    expect(mixer.playKey).toBe(0)
    keys.mockResolvedValue({ semitones: [0, 2] })
    const render = () => Mixer({ mixer, song: currentSong, compact: false, position: 0, duration: 100, keyOpen: false, onKeyOpenChange: () => {} })
    mixer.makeKey({ key: 2, gender: null }); await flush()
    expect(mixer.keyLoading).toBe(2)
    expect(findElement(render(), (item) => item.props['aria-label'] === '가이드')!.props.disabled).toBe(true)
    expect(findElement(render(), (item) => item.type === Spinner)).toBeDefined()
    for (let i = 0; i < 8 && mixer.playKey !== 2; i += 1) await flush()
    await flush()
    expect(findElement(render(), (item) => item.props['aria-label'] === '가이드')!.props.disabled).toBe(false)
    expect(track.mock.calls.slice(-2).map((call: unknown[]) => [call[1], call[4]])).toEqual([['mr', 2], ['vocals', 2]])
    expect(mixer.playKey).toBe(2); expect(mixer.keyLoading).toBeNull()
    expect(mixer.readyKeys).toContain(2); expect(keys.mock.calls.length).toBeGreaterThan(1)
    await vi.advanceTimersByTimeAsync(300); await flush()
    expect((api.previewPeak as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[5]).toBe(2)
    await mixer.hearKey({ key: 2, gender: null })
    expect(api.previewKey).not.toHaveBeenCalled()
  })
  it('가이드가 켜져 있으면 가이드도 같은 키로 함께 바꾼다', async () => {
    ;(api as unknown as { playbackKeys: () => Promise<{ semitones: number[] }> }).playbackKeys = async () => ({ semitones: [] })
    await ready()
    await mixer.toggleGuide(); await flush()
    const track = api.mixerTrack as ReturnType<typeof vi.fn>
    mixer.makeKey({ key: -3, gender: null })
    for (let i = 0; i < 8 && mixer.playKey !== -3; i += 1) await flush()
    expect(track.mock.calls.slice(-3).map((call: unknown[]) => [call[1], call[4]])).toEqual([['mr', -3], ['vocals', -3], ['guide', -3]])
    await flush()
    expect(track.mock.calls.filter((call: unknown[]) => call[1] === 'guide')).toHaveLength(2)
  })
  it('저장된 키가 이미 만들어져 있으면 열 때 그 키로 바로 듣고, 만든 키를 고르면 고른 키도 맞춘다', async () => {
    currentSong = { ...song, export_defaults: exportDefaults({ ...song.export_defaults, variants: [{ key: 2, gender: null }] }) }
    ;(api as unknown as { playbackKeys: () => Promise<{ semitones: number[] }> }).playbackKeys = async () => ({ semitones: [0, 2, 4] })
    await ready()
    for (let i = 0; i < 6 && mixer.playKey !== 2; i += 1) await flush()
    expect(mixer.playKey).toBe(2)
    mixer.chooseReadyKey(4)
    for (let i = 0; i < 6 && mixer.playKey !== 4; i += 1) await flush()
    expect(mixer.playKey).toBe(4); expect(mixer.key).toBe(4)
    expect(api.updateSong).toHaveBeenCalledWith(song.id, { mixer_key: { key: 4, gender: null } })
  })
  it('저장된 키를 열 때 미리듣기 중이라 못 바꿨으면 미리듣기가 끝난 뒤 다시 시도한다', async () => {
    currentSong = { ...song, export_defaults: exportDefaults({ ...song.export_defaults, variants: [{ key: 2, gender: null }] }) }
    let release: (value: { semitones: number[] }) => void = () => {}
    ;(api as unknown as { playbackKeys: () => Promise<{ semitones: number[] }> }).playbackKeys = () => new Promise((resolve) => { release = resolve })
    await ready()
    await vi.advanceTimersByTimeAsync(300); await flush()
    expect(mixer.reduction).not.toBeNull()
    await mixer.hearKey({ key: 4, gender: null }); await flush()
    expect(mixer.preview).not.toBe('idle')
    release({ semitones: [0, 2] }); await flush(); await flush()
    expect(mixer.readyKeys).toEqual([0, 2]); expect(mixer.playKey).toBe(0)
    mixer.stopPreview()
    for (let i = 0; i < 6 && mixer.playKey !== 2; i += 1) await flush()
    expect(mixer.playKey).toBe(2)
  })
  it('열 때 저장된 키를 불러오는 동안 첫 번째 키가 다른 곳에서 바뀌면 옛 키로 되돌려 저장하지 않는다', async () => {
    currentSong = { ...song, export_defaults: exportDefaults({ ...song.export_defaults, variants: [{ key: 2, gender: null }] }) }
    ;(api as unknown as { playbackKeys: () => Promise<{ semitones: number[] }> }).playbackKeys = async () => ({ semitones: [0, 2] })
    const track = api.mixerTrack as ReturnType<typeof vi.fn>
    const base = track.getMockImplementation() as (id: string, name: string) => Promise<unknown>
    let release: () => void = () => undefined
    track.mockImplementation(async (id: string, name: string, _method: string, _signal: AbortSignal, semitones: number) => {
      if (name === 'vocals' && semitones === 2) await new Promise<void>((resolve) => { release = resolve })
      return base(id, name)
    })
    await ready()
    for (let i = 0; i < 6 && mixer.keyLoading !== 2; i += 1) await flush()
    expect(mixer.keyLoading).toBe(2)
    currentSong = { ...currentSong, export_defaults: exportDefaults({ ...currentSong.export_defaults, variants: [{ key: 4, gender: null }] }) }
    harness!.rerender(); await flush()
    release()
    for (let i = 0; i < 6 && mixer.playKey !== 2; i += 1) await flush()
    expect(mixer.playKey).toBe(2); expect(mixer.key).toBe(4)
    expect(api.updateSong).not.toHaveBeenCalled()
  })
  it('키를 바꾸는 중 다른 키를 고르면 앞 키의 늦은 결과는 버리고 마지막 키만 쓴다', async () => {
    ;(api as unknown as { playbackKeys: () => Promise<{ semitones: number[] }> }).playbackKeys = async () => ({ semitones: [] })
    await ready()
    const track = api.mixerTrack as ReturnType<typeof vi.fn>
    const base = track.getMockImplementation() as (id: string, name: string) => Promise<unknown>
    const held = new Map<number, () => void>()
    track.mockImplementation(async (id: string, name: string, _method: string, _signal: AbortSignal, semitones: number) => {
      if (name === 'vocals' && (semitones === 1 || semitones === 2)) await new Promise<void>((resolve) => held.set(semitones, resolve))
      return base(id, name)
    })
    mixer.makeKey({ key: 1, gender: null }); for (let i = 0; i < 6 && !held.has(1); i += 1) await flush()
    expect(mixer.keyLoading).toBe(1)
    mixer.makeKey({ key: 2, gender: null })
    held.get(1)!()
    for (let i = 0; i < 10; i += 1) await Promise.resolve()
    for (let i = 0; i < 6 && !held.has(2); i += 1) await flush()
    expect(mixer.playKey).toBe(0); expect(mixer.keyLoading).toBe(2)
    held.get(2)!()
    for (let i = 0; i < 6 && mixer.playKey !== 2; i += 1) await flush()
    expect(mixer.playKey).toBe(2); expect(mixer.keyLoading).toBeNull()
  })
  it('키 변환이 실패하면 알리고 다시 시도할 수 있다', async () => {
    ;(api as unknown as { playbackKeys: () => Promise<{ semitones: number[] }> }).playbackKeys = async () => ({ semitones: [] })
    await ready()
    ;(api.mixerTrack as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('shift'))
    mixer.makeKey({ key: 1, gender: null }); for (let i = 0; i < 6 && !mixer.errors.key; i += 1) await flush()
    expect(mixer.playKey).toBe(0); expect(mixer.errors.key).toBe('키 +1 만들기에 실패했습니다.')
    mixer.retry('key'); for (let i = 0; i < 6 && mixer.playKey !== 1; i += 1) await flush()
    expect(mixer.playKey).toBe(1); expect(mixer.errors.key).toBeNull()
  })
  it('키 만들기에 실패한 뒤 미리듣기를 시작하면 지난 실패를 지운다', async () => {
    ;(api as unknown as { playbackKeys: () => Promise<{ semitones: number[] }> }).playbackKeys = async () => ({ semitones: [] })
    await ready(); await vi.advanceTimersByTimeAsync(300); await flush()
    ;(api.mixerTrack as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('shift'))
    mixer.makeKey({ key: 1, gender: null }); for (let i = 0; i < 6 && !mixer.errors.key; i += 1) await flush()
    expect(mixer.errors.key).toBeTruthy()
    await mixer.hearKey({ key: 1, gender: null }); await flush()
    expect(api.previewKey).toHaveBeenCalledOnce(); expect(mixer.errors.key).toBeNull()
  })
  it('믹서 줄은 만드는 중에 취소할 수 있고, 저장된 키와 재생 키가 다르면 둘 다 보인다', async () => {
    await ready()
    const cancelKey = vi.fn()
    const render = (patch: Partial<typeof mixer>) => Mixer({ mixer: { ...mixer, ...patch }, song: currentSong, compact: false, position: 0, duration: 100, keyOpen: false, onKeyOpenChange: () => {} })
    const different = (tree: ReturnType<typeof render>) => findElement(tree, (item) => Array.isArray(item.props.children) && item.props.children.join('') === '내보내기 첫 번째 키 +2 · 재생 키 원키')
    const making = render({ keyLoading: 2, key: 2, playKey: 0, cancelKey })
    ;(findElement(making, (item) => item.props.children === '취소')!.props.onClick as () => void)()
    expect(cancelKey).toHaveBeenCalledOnce(); expect(different(making)).toBeUndefined()
    expect(different(render({ key: 2, playKey: 0 }))).toBeDefined()
    expect(different(render({ key: 2, playKey: 2 }))).toBeUndefined()
  })
})

it('오디오 엔진을 만들지 못하면 믹서를 오류로 보이고, 다시 시도하면 새로 만든다', async () => {
  vi.stubGlobal('AudioContext', class { constructor() { throw new Error('no audio') } })
  await mount(); await flush()
  expect(mixer.load).toBe('error')
  expect(mixer.errors.load).toBe('믹서를 준비하지 못했습니다.')
  vi.stubGlobal('AudioContext', FakeContext)
  mixer.retry('load'); await flush(); await flush(); await flush()
  expect(mixer.load).toBe('ready')
  expect(mixer.errors.load).toBeNull()
})

it('저장된 가이드 켜기로 가이드를 받는 동안 로딩 중으로 보이고, 실패하면 같은 조건에서 다시 받지 않는다', async () => {
  currentSong = { ...song, export_defaults: exportDefaults({ ...song.export_defaults, guide: true }) }
  const track = api.mixerTrack as ReturnType<typeof vi.fn>
  let finish!: () => void
  const base = track.getMockImplementation() as (id: string, name: string) => Promise<unknown>
  track.mockImplementation(async (id: string, name: string) => {
    if (name === 'guide') { await new Promise<void>((resolve) => { finish = resolve }); throw new Error('guide') }
    return base(id, name)
  })
  await mount(); await flush(); await flush(); await flush()
  expect(mixer.load).toBe('ready')
  expect(mixer.guideLoading).toBe(true)
  finish(); await flush(); await flush()
  expect(mixer.guideLoading).toBe(false)
  expect(mixer.errors.guide).toBeTruthy()
  await flush()
  expect(track.mock.calls.filter((call: unknown[]) => call[1] === 'guide')).toHaveLength(1)
  mixer.retry('guide'); await flush()
  expect(track.mock.calls.filter((call: unknown[]) => call[1] === 'guide')).toHaveLength(2)
  expect(mixer.guideLoading).toBe(true)
})

it('다른 곳에서 저장된 가이드 음량으로 슬라이더를 옮기면 이미 저장된 값이라 다시 저장하지 않는다', async () => {
  await mount(); await flush()
  currentSong = { ...currentSong, export_defaults: exportDefaults({ ...currentSong.export_defaults, guide_level_db: -2 }) }
  harness!.rerender(); await flush()
  mixer.setTrack('guide', { db: -2 }); await vi.advanceTimersByTimeAsync(600); await flush()
  expect(api.updateSong).not.toHaveBeenCalled()
  expect(mixer.guideSaving).toBe(false)
})

it('다른 곳에서 저장된 가이드 음량을 반영하되, 음량을 고치는 중에는 덮지 않는다', async () => {
  await mount(); await flush()
  currentSong = { ...currentSong, export_defaults: exportDefaults({ ...currentSong.export_defaults, guide_level_db: -2 }) }
  harness!.rerender(); await flush()
  expect(mixer.controls.guide.db).toBe(-2)
  mixer.setTrack('guide', { db: -4 }); await flush()
  currentSong = { ...currentSong, export_defaults: exportDefaults({ ...currentSong.export_defaults, guide_level_db: -1 }) }
  harness!.rerender(); await flush()
  expect(mixer.controls.guide.db).toBe(-4)
})
