import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import type { PracticeEngine } from '@/features/practice/engine/practiceEngine'
import { computerMics, DEFAULT_MIC, MicInput, type MicCatalog } from '@/features/practice/mic/micInput'
import { MIC_KEY } from '@/features/practice/mic/micMemory'
import { useScoring } from '@/features/practice/useScoring'

const CAPTURE_RATE = 48000
const CONTEXT_RATE = 44100
const BLOCK = 8192
const LAG = 0.37
const START_MS = 1_000_000

let clock = START_MS
let chunks: ReadableStreamDefaultController<unknown> | null = null
class FakeTrack extends EventTarget {
  readyState = 'live'
  stop() { this.readyState = 'ended' }
  clone() { return new FakeTrack() }
  getSettings() { return { deviceId: 'phone', latency: 0.04 } }
}
interface FakePort { postMessage: (command: unknown) => void; onmessage?: (event: { data: unknown }) => void }
const ports: FakePort[] = []
class FakeNode { gain = {}; port: FakePort = { postMessage: () => {} }; constructor() { ports.push(this.port) } connect = (next: unknown) => next; disconnect = () => {} }
class FakeProcessor { readonly readable = new ReadableStream({ start: (controller) => { chunks = controller } }) }
const delays: number[] = []
const routes: (string | undefined)[] = []
let stored: Map<string, string>
const engine = { current: { duration: 60, notes: [[0, 1, 60]], heardAt: () => null, output: new FakeNode(), context: {
  currentTime: 0, outputLatency: 0.2, sampleRate: CONTEXT_RATE, destination: {}, audioWorklet: { addModule: async () => {} }, resume: async () => {},
  getOutputTimestamp: () => ({ contextTime: 0, performanceTime: START_MS })
} } as unknown as PracticeEngine }
let harness: HookHarness
let scoring: ReturnType<typeof useScoring>

async function settle() { for (let turn = 0; turn < 3; turn += 1) { await new Promise((resolve) => { setTimeout(resolve, 0) }); await harness.flush() } }
function voice(seconds: number): Float32Array {
  let state = 7
  const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648 }
  let level = 0.1
  return Float32Array.from({ length: seconds * CAPTURE_RATE }, (_, index) => { if (index % 960 === 0) level = 10 ** (-3 * random()); return level * (random() - 0.5) })
}
async function sing(seconds: number, otherClockMs = 0): Promise<void> {
  const sung = voice(seconds)
  const worklet = ports.find((port) => port.onmessage)
  let captured = 0
  for (let at = 0; at + BLOCK <= seconds * CONTEXT_RATE; at += BLOCK) {
    const arrivedMs = ((at + BLOCK) / CONTEXT_RATE + LAG) * 1000
    for (; captured < sung.length && captured / CAPTURE_RATE * 1000 < arrivedMs; captured += 480) {
      const piece = sung.slice(captured, captured + 480)
      clock = START_MS + captured / CAPTURE_RATE * 1000 + 80
      chunks?.enqueue({ timestamp: (otherClockMs + START_MS + captured / CAPTURE_RATE * 1000) * 1000, numberOfFrames: piece.length, sampleRate: CAPTURE_RATE, copyTo: (target: Float32Array) => { target.set(piece) }, close: () => {} })
    }
    await settle()
    const pcm = new Int16Array(BLOCK * 3)
    for (let index = 0; index < BLOCK; index += 1) pcm[index * 3] = sung[Math.min(sung.length - 1, Math.round((at + index) * CAPTURE_RATE / CONTEXT_RATE))] * 32767
    worklet?.onmessage?.({ data: { kind: 'sound', sound: { at: at + LAG * CONTEXT_RATE, pcm } } })
  }
}

function open(mics: MicCatalog) {
  harness = new HookHarness(() => { scoring = useScoring(engine, () => {}, (_, delay, route) => { delays.push(delay); routes.push(route) }, mics); return null })
}
beforeEach(() => {
  delays.length = 0
  routes.length = 0
  stored = new Map()
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) } } })
  ports.length = 0
  clock = START_MS
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: async () => [], getUserMedia: async () => { const track = new FakeTrack(); return { getTracks: () => [track], getAudioTracks: () => [track] } } } })
  for (const name of ['MediaStreamAudioSourceNode', 'AudioWorkletNode', 'GainNode']) vi.stubGlobal(name, FakeNode)
  vi.stubGlobal('MediaStreamTrackProcessor', FakeProcessor)
})
afterEach(() => { harness.unmount(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('폰에서는 들린 시각부터 워클릿까지 잰 지연을 마이크가 알려 준 값 대신 쓴다', async () => {
  open({ ...computerMics, latencyKey: (id) => id, measuresInput: true })
  await settle(); scoring.toggle(); await settle()
  await sing(8)
  expect(delays[0]).toBeCloseTo(0.24, 5)
  expect(delays.at(-1)).toBeCloseTo(LAG, 2)
  expect(console.info).toHaveBeenCalledWith('[recording] 출력 지연 0.200초, 입력 지연 0.170초')
})

it('컴퓨터에서는 재지 않고 전처럼 출력 지연에 마이크가 알려 준 값을 더한다', async () => {
  open(computerMics)
  await settle(); scoring.toggle(); await settle()
  await sing(8)
  expect(delays.length).toBeGreaterThan(20)
  expect(new Set(delays)).toEqual(new Set([0.2 + 0.04]))
})

it('캡처 시각이 다른 시계면 재지 않고 전처럼 계산한다', async () => {
  open({ ...computerMics, latencyKey: (id) => id, measuresInput: true })
  await settle(); scoring.toggle(); await settle()
  await sing(8, 86_400_000)
  expect(new Set(delays)).toEqual(new Set([0.2 + 0.04]))
})

it('폰에서는 네이티브로 잰 출력 보정을 더하고, 시간차 맞추기 저장값이 있으면 그 값만 쓴다', async () => {
  open({ ...computerMics, latencyKey: (id) => id, measuresInput: true, missedOutput: (outputLatency: number) => outputLatency === 0.2 ? 0.44 : 0 })
  await settle(); scoring.toggle(); await settle()
  await sing(8)
  expect(delays[0]).toBeCloseTo(0.2 + 0.44 + 0.04, 9)
  expect(delays.at(-1)).toBeCloseTo(LAG + 0.44, 2)
  harness.unmount(); delays.length = 0; ports.length = 0
  const saved = JSON.stringify({ device: 'default', latency: { phone: 0.5 } })
  vi.stubGlobal('window', { localStorage: { getItem: (key: string) => key === MIC_KEY ? saved : null, setItem: () => {} } })
  open({ ...computerMics, latencyKey: (id) => id, measuresInput: true, missedOutput: (outputLatency: number) => outputLatency === 0.2 ? 0.44 : 0 })
  await settle(); scoring.toggle(); await settle()
  await sing(8)
  expect(new Set(delays)).toEqual(new Set([0.2 + 0.5]))
})

it('입력 실측 전에는 이 경로에서 마지막으로 잰 값을 쓰고, 쓰는 지연이 50ms 넘게 바뀔 때만 묶음을 나눈다', async () => {
  const phone = { ...computerMics, latencyKey: (id: string) => id, followsVoice: true, measuresInput: true }
  open(phone)
  await settle(); scoring.toggle(); await settle()
  await sing(8)
  expect(new Set(routes)).toEqual(new Set(['phone 1', 'phone 2']))
  expect(routes.slice(0, routes.indexOf('phone 2')).length).toBeGreaterThan(5)
  harness.unmount(); delays.length = 0; routes.length = 0; ports.length = 0
  open(phone)
  await settle(); scoring.toggle(); await settle()
  await sing(8)
  expect(delays[0]).toBeCloseTo(LAG, 2)
  expect(new Set(routes)).toEqual(new Set(['phone 1']))
})

it('맞춘 시간차는 잰 마이크와 소리 나는 기기에서만 보인다', async () => {
  let output = '스피커'
  open({ ...computerMics, idOf: async () => DEFAULT_MIC, chosenId: async (device) => device, latencyKey: (id) => `${id} → ${output}` })
  await settle()
  expect(await scoring.calibratedSeconds(DEFAULT_MIC)).toBeNull()
  vi.spyOn(MicInput.prototype, 'measureRoundTrip').mockResolvedValue(0.25)
  expect(await scoring.calibrate(new AbortController().signal, () => {})).toEqual({ seconds: 0.25 })
  expect(await scoring.calibratedSeconds(DEFAULT_MIC)).toBe(0.25); expect(await scoring.calibratedSeconds('Bluetooth headset')).toBeNull()
  output = '이어폰'
  expect(await scoring.calibratedSeconds(DEFAULT_MIC)).toBeNull()
  output = '스피커'
  expect(await scoring.calibratedSeconds(DEFAULT_MIC)).toBe(0.25)
})
