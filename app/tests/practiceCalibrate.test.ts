import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import type { PracticeEngine } from '@/features/practice/engine/practiceEngine'
import { MIC_LOST, MicInput } from '@/features/practice/mic/micInput'
import { useScoring } from '@/features/practice/useScoring'

class FakeTrack extends EventTarget {
  readyState = 'live'
  stop() { this.readyState = 'ended' }
  getSettings() { return { deviceId: 'usb', latency: 0.01 } }
}
const commands: unknown[] = []
interface FakePort { postMessage: (command: unknown) => void; onmessage?: (event: { data: unknown }) => void }
const ports: FakePort[] = []
class FakeNode { gain = {}; port: FakePort = { postMessage: (command) => { commands.push(command) } }; constructor() { ports.push(this.port) } connect = (next: unknown) => next; disconnect = () => {}; start = () => { this.ended?.() }; stop = () => {}; ended?: () => void; addEventListener = (_type: string, listener: () => void) => { this.ended = listener } }
let pending: (() => FakeTrack)[]
let harness: HookHarness
let scoring: ReturnType<typeof useScoring>
const pause = vi.fn()
const heard = vi.fn()
const engine = { current: { duration: 10, notes: [[0, 1, 60]], heardAt: () => null, output: new FakeNode(), context: { currentTime: 0, outputLatency: 0, sampleRate: 44100, destination: {}, audioWorklet: { addModule: async () => {} }, resume: async () => {} } } as unknown as PracticeEngine }

async function settle() { for (let turn = 0; turn < 5; turn += 1) { await new Promise((resolve) => { setTimeout(resolve, 0) }); await harness.flush() } }
beforeEach(async () => {
  pending = []
  commands.length = 0
  ports.length = 0
  vi.stubGlobal('navigator', { mediaDevices: {
    enumerateDevices: async () => [],
    getUserMedia: () => new Promise((resolve) => { pending.push(() => { const track = new FakeTrack(); resolve({ getTracks: () => [track], getAudioTracks: () => [track] }); return track }) })
  } })
  for (const name of ['MediaStreamAudioSourceNode', 'AudioWorkletNode', 'AudioBufferSourceNode', 'GainNode']) vi.stubGlobal(name, FakeNode)
  vi.stubGlobal('AudioBuffer', class { copyToChannel() {} })
  harness = new HookHarness(() => { scoring = useScoring(engine, pause, heard); return null })
  await settle()
})
afterEach(() => { harness.unmount(); vi.unstubAllGlobals() })

it('마이크가 열리기 전에 시간차 맞추기를 취소하고 마이크를 켜면 켜진 채로 남는다', async () => {
  const cancelled = new AbortController()
  const first = scoring.calibrate(cancelled.signal, () => {})
  await settle(); cancelled.abort()
  scoring.toggle(); await settle()
  const tracks = pending.map((open) => open())
  expect(await first).toBeNull(); await settle()
  expect(scoring.state).toBe('on'); expect(tracks.map((track) => track.readyState)).toEqual(['ended', 'live'])
})

it('마이크가 열리기 전에 취소하고 다시 재면 두 번째 측정이 이어진다', async () => {
  const cancelled = new AbortController()
  const again = new AbortController()
  const first = scoring.calibrate(cancelled.signal, () => {})
  await settle(); cancelled.abort()
  const second = scoring.calibrate(again.signal, () => {}); await settle()
  const tracks = pending.map((open) => open())
  expect(await first).toBeNull(); await settle()
  expect(tracks.map((track) => track.readyState)).toEqual(['ended', 'live'])
  again.abort()
  expect(await second).toBeNull(); expect(tracks[1].readyState).toBe('ended')
})

it('재는 중에 연결이 끊기면 기다리지 않고 끊겼다고 알린다', async () => {
  const started = performance.now()
  const result = scoring.calibrate(new AbortController().signal, () => {})
  await settle()
  const track = pending[0](); await settle()
  track.dispatchEvent(new Event('ended'))
  expect(await result).toEqual({ failure: MIC_LOST }); expect(performance.now() - started).toBeLessThan(1000)
  expect(commands.at(-1)).toBe('stop')
})

it('마이크를 켜지 못한 뒤 다른 마이크를 고르면 오류가 사라진다', async () => {
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => Promise.reject(new DOMException('', 'OverconstrainedError')) } })
  scoring.toggle(); await settle()
  expect(scoring.error).not.toBeNull()
  scoring.choose('usb'); await settle()
  expect(scoring.error).toBeNull()
})

it('시간차를 맞추면 그때 뺀 장치 지연으로 다시 고정해, 잰 시간차를 그대로 쓴다', async () => {
  const context = engine.current!.context as unknown as { outputLatency: number }
  const delays = async (measured: number) => {
    context.outputLatency = measured
    for (const port of ports) port.onmessage?.({ data: { kind: 'sound', sound: { at: 0, pcm: new Int16Array(3) } } })
    return heard.mock.calls.at(-1)![1] as number
  }
  scoring.toggle(); await settle(); pending[0](); await settle()
  expect(await delays(0.1)).toBeCloseTo(0.11, 9); expect(await delays(0.115)).toBeCloseTo(0.11, 9)
  const measure = vi.spyOn(MicInput.prototype, 'measureRoundTrip').mockResolvedValue(0.25)
  expect(await scoring.calibrate(new AbortController().signal, () => {})).toEqual({ seconds: 0.25 }); measure.mockRestore()
  expect(await delays(0.11)).toBeCloseTo(0.25, 9)
  context.outputLatency = 0
})

function trial() {
  const finish = new AbortController()
  const cancel = new AbortController()
  const onLevel = vi.fn()
  const onRecord = vi.fn()
  const onReplay = vi.fn()
  return { finish, cancel, onRecord, onLevel, onReplay, options: { finish: finish.signal, cancel: cancel.signal, onRecord, onLevel, onReplay } }
}

it('켜 둔 마이크로 시험하면 새로 열지 않고, 끝난 뒤 켜진 채로 채점을 이어 간다', async () => {
  scoring.toggle(); await settle()
  const track = pending[0](); await settle()
  const { finish, onLevel, onReplay, options } = trial()
  const result = scoring.tryMic(options); await settle()
  expect(pause).toHaveBeenCalled(); expect(commands.at(-1)).toBe('record')
  ports.find((port) => port.onmessage)!.onmessage!({ data: { kind: 'samples', at: 0, samples: new Float32Array(4410).fill(0.1) } })
  expect(onLevel).toHaveBeenLastCalledWith(expect.closeTo(2 / 3, 5))
  finish.abort(); await settle()
  expect(onReplay).toHaveBeenCalledOnce(); expect(await result).toBeNull()
  expect(commands.at(-1)).toBe('listen'); expect(pending).toHaveLength(1); expect(track.readyState).toBe('live'); expect(scoring.state).toBe('on')
})

it('마이크가 열리기 전에 시험을 그만두면 늦게 열린 마이크를 닫는다', async () => {
  const { cancel, onReplay, options } = trial()
  const result = scoring.tryMic(options); await settle()
  cancel.abort()
  const track = pending[0]()
  expect(await result).toBeNull(); expect(track.readyState).toBe('ended'); expect(onReplay).not.toHaveBeenCalled()
})

it('시험하는 중에 연결이 끊기면 들려주지 않고 끊겼다고 알린다', async () => {
  const { onReplay, options } = trial()
  const result = scoring.tryMic(options); await settle()
  const track = pending[0](); await settle()
  track.dispatchEvent(new Event('ended'))
  expect(await result).toBe(MIC_LOST); expect(onReplay).not.toHaveBeenCalled()
})

it('켜 둔 마이크를 바꾸고 바로 시험하면 새 마이크가 열리기를 기다려 쓰고, 끝난 뒤에도 켜 둔다', async () => {
  scoring.toggle(); await settle(); pending[0](); await settle()
  scoring.choose('usb'); await settle()
  const { finish, onRecord, options } = trial()
  const result = scoring.tryMic(options); await settle()
  expect(onRecord).not.toHaveBeenCalled(); expect(pending).toHaveLength(2)
  const track = pending[1](); await settle()
  expect(onRecord).toHaveBeenCalledOnce()
  finish.abort(); expect(await result).toBeNull(); await settle()
  expect(pending).toHaveLength(2); expect(track.readyState).toBe('live'); expect(scoring.state).toBe('on')
})

it('부르다가 시험하면 늦게 도착하는 마지막 소리까지 받은 뒤에 녹음 방식을 바꾼다', async () => {
  scoring.toggle(); await settle(); pending[0](); await settle()
  const heardAt = vi.spyOn(engine.current!, 'heardAt').mockReturnValue({ position: 1, semitones: 0 })
  const { cancel, options } = trial()
  const result = scoring.tryMic(options); await settle()
  expect(commands).not.toContain('record')
  await vi.waitFor(() => expect(commands).toContain('record'), 2000)
  cancel.abort(); expect(await result).toBeNull(); heardAt.mockRestore()
})

it('들려주는 중에 그만두면 바로 끝내고 마이크를 닫는다', async () => {
  const replay = vi.spyOn(MicInput.prototype, 'replay').mockImplementation((_samples, signal) => new Promise((resolve) => { signal.addEventListener('abort', () => resolve()) }))
  const { finish, cancel, onReplay, options } = trial()
  const result = scoring.tryMic(options); await settle()
  const track = pending[0](); await settle()
  finish.abort(); await settle()
  expect(onReplay).toHaveBeenCalledOnce(); expect(track.readyState).toBe('live')
  cancel.abort(); expect(await result).toBeNull(); expect(track.readyState).toBe('ended'); replay.mockRestore()
})
