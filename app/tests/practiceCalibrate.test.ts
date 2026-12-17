import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HookHarness } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import type { PracticeEngine } from '@/features/practice/engine/practiceEngine'
import { MIC_LOST } from '@/features/practice/mic/micInput'
import { useScoring } from '@/features/practice/useScoring'

class FakeTrack extends EventTarget {
  readyState = 'live'
  stop() { this.readyState = 'ended' }
  getSettings() { return { deviceId: 'usb', latency: 0.01 } }
}
const commands: unknown[] = []
class FakeNode { gain = {}; port = { postMessage: (command: unknown) => { commands.push(command) } }; connect = (next: unknown) => next; disconnect = () => {}; start = () => {}; stop = () => {} }
let pending: (() => FakeTrack)[]
let harness: HookHarness
let scoring: ReturnType<typeof useScoring>
const pause = vi.fn()
const engine = { current: { duration: 10, notes: [[0, 1, 60]], heardAt: () => null, output: new FakeNode(), context: { currentTime: 0, outputLatency: 0, sampleRate: 44100, destination: {}, audioWorklet: { addModule: async () => {} }, resume: async () => {} } } as unknown as PracticeEngine }

async function settle() { for (let turn = 0; turn < 5; turn += 1) { await new Promise((resolve) => { setTimeout(resolve, 0) }); await harness.flush() } }
beforeEach(async () => {
  pending = []
  commands.length = 0
  vi.stubGlobal('navigator', { mediaDevices: {
    enumerateDevices: async () => [],
    getUserMedia: () => new Promise((resolve) => { pending.push(() => { const track = new FakeTrack(); resolve({ getTracks: () => [track], getAudioTracks: () => [track] }); return track }) })
  } })
  for (const name of ['MediaStreamAudioSourceNode', 'AudioWorkletNode', 'AudioBufferSourceNode', 'GainNode']) vi.stubGlobal(name, FakeNode)
  vi.stubGlobal('AudioBuffer', class { copyToChannel() {} })
  harness = new HookHarness(() => { scoring = useScoring(engine, pause); return null })
  await settle()
})
afterEach(() => { harness.unmount(); vi.unstubAllGlobals() })

it('마이크가 열리기 전에 시간차 맞추기를 취소하고 마이크를 켜면 켜진 채로 남는다', async () => {
  const cancelled = new AbortController()
  const first = scoring.calibrate(cancelled.signal)
  await settle(); cancelled.abort()
  scoring.toggle(); await settle()
  const tracks = pending.map((open) => open())
  expect(await first).toBeNull(); await settle()
  expect(scoring.state).toBe('on'); expect(tracks.map((track) => track.readyState)).toEqual(['ended', 'live'])
})

it('마이크가 열리기 전에 취소하고 다시 재면 두 번째 측정이 이어진다', async () => {
  const cancelled = new AbortController()
  const again = new AbortController()
  const first = scoring.calibrate(cancelled.signal)
  await settle(); cancelled.abort()
  const second = scoring.calibrate(again.signal); await settle()
  const tracks = pending.map((open) => open())
  expect(await first).toBeNull(); await settle()
  expect(tracks.map((track) => track.readyState)).toEqual(['ended', 'live'])
  again.abort()
  expect(await second).toBeNull(); expect(tracks[1].readyState).toBe('ended')
})

it('재는 중에 연결이 끊기면 기다리지 않고 끊겼다고 알린다', async () => {
  const started = performance.now()
  const result = scoring.calibrate(new AbortController().signal)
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
