import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('signalsmith-stretch', () => ({ default: {} }))
vi.mock('signalsmith-stretch?url', () => ({ default: '/stretch.js' }))
import { trimmed } from '@/phone/practiceSound'

class FakeBuffer {
  readonly length: number; readonly numberOfChannels: number; readonly sampleRate: number
  private readonly channels: Float32Array<ArrayBuffer>[]
  constructor(shape: { length: number; numberOfChannels: number; sampleRate: number }) {
    this.length = shape.length; this.numberOfChannels = shape.numberOfChannels; this.sampleRate = shape.sampleRate
    this.channels = Array.from({ length: shape.numberOfChannels }, () => new Float32Array(shape.length))
  }
  getChannelData(channel: number) { return this.channels[channel] }
  copyToChannel(source: Float32Array, channel: number) { this.channels[channel].set(source) }
}
const audio = { sampleRate: 44100, frames: 44100, priming: 1024 }
beforeEach(() => { vi.stubGlobal('AudioBuffer', FakeBuffer) })
afterEach(() => { vi.unstubAllGlobals() })

it('48kHz 폰에서 디코더가 남긴 AAC 앞부분을 빼고 원래 길이로 맞춘다', () => {
  const start = Math.round(1024 * 48000 / 44100)
  const decoded = new FakeBuffer({ length: 49600, numberOfChannels: 2, sampleRate: 48000 })
  decoded.getChannelData(0)[start] = 1; decoded.getChannelData(1)[start] = -1
  const cut = trimmed(decoded as unknown as AudioBuffer, audio)
  expect(cut.length).toBe(48000); expect(cut.sampleRate).toBe(48000)
  expect(cut.getChannelData(0)[0]).toBe(1); expect(cut.getChannelData(1)[0]).toBe(-1)
})

it('디코더가 이미 앞부분을 뺐으면 그대로 쓴다', () => {
  const decoded = new FakeBuffer({ length: 48000, numberOfChannels: 2, sampleRate: 48000 }) as unknown as AudioBuffer
  expect(trimmed(decoded, audio)).toBe(decoded)
})

it('조금 짧게 디코드돼도 두 트랙의 길이가 같다', () => {
  const decoded = new FakeBuffer({ length: 47990, numberOfChannels: 1, sampleRate: 48000 }) as unknown as AudioBuffer
  expect(trimmed(decoded, audio).length).toBe(48000)
})
