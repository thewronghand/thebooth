import { RECORDED_RATE } from '@/features/practice/recording/songRecorder'
import { createStretch } from '@/phone/stretch'
import { KEY_FADE, type KeyRun } from './mix'

const PREROLL = Math.round(0.5 * RECORDED_RATE)
const PCM_SCALE = 32767
const HEADROOM = 2

export interface Backing { sound: Int16Array<ArrayBuffer>; gain: number }
export type Shift = (track: AudioBuffer, first: number, count: number, semitones: number) => Promise<AudioBuffer>

function cut(track: AudioBuffer, channel: number, first: number, count: number): Float32Array<ArrayBuffer> {
  const part = new Float32Array(count)
  const from = Math.max(0, first)
  const until = Math.min(track.length, first + count)
  if (until > from) part.set(track.getChannelData(channel).subarray(from, until), from - first)
  return part
}

export async function shiftKey(track: AudioBuffer, first: number, count: number, semitones: number): Promise<AudioBuffer> {
  const context = new OfflineAudioContext(track.numberOfChannels, count + PREROLL, RECORDED_RATE)
  // 외부 제약: signalsmith-stretch 워클릿은 멈춰 있을 때 입력 목록을 읽으므로 쓰지 않는 입력도 하나 있어야 한다.
  const node = await createStretch(context, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [track.numberOfChannels] })
  const channels = Array.from({ length: track.numberOfChannels }, (_, channel) => cut(track, channel, first - PREROLL, count + 2 * PREROLL))
  await node.addBuffers(channels, channels.map((channel) => channel.buffer))
  await node.schedule({ active: true, rate: 1, output: 0, input: 0, semitones })
  node.connect(context.destination)
  return context.startRendering()
}

function peakOf(track: AudioBuffer): number {
  let peak = 0
  for (let channel = 0; channel < track.numberOfChannels; channel += 1) for (const value of track.getChannelData(channel)) peak = Math.max(peak, Math.abs(value))
  return peak
}

export async function backingFor(track: AudioBuffer, trackGain: number, runs: readonly KeyRun[], shift: Shift = shiftKey): Promise<Backing> {
  const origin = runs[0].start
  const size = runs[runs.length - 1].end - origin
  const scale = Math.max(1e-6, peakOf(track) * HEADROOM)
  const sound = new Int16Array(size * 2)
  const half = KEY_FADE >> 1
  const rise = (at: number) => at < 2 * half ? Math.sin(Math.PI / 2 * at / (2 * half - 1)) : 1
  for (const [index, { start, end, semitones }] of runs.entries()) {
    const fadesIn = index > 0
    const fadesOut = index < runs.length - 1
    const first = fadesIn ? Math.max(origin, start - half) : start
    const last = fadesOut ? Math.min(origin + size, end + half) : end
    const shifted = semitones === 0 ? null : await shift(track, first, last - first, semitones)
    for (let side = 0; side < 2; side += 1) {
      const channel = Math.min(side, track.numberOfChannels - 1)
      const samples = (shifted ?? track).getChannelData(channel)
      const offset = shifted ? PREROLL : first
      for (let at = 0; at < last - first; at += 1) {
        const level = (fadesIn ? rise(at) : 1) * (fadesOut ? rise(last - first - 1 - at) : 1)
        const to = (first - origin + at) * 2 + side
        sound[to] = Math.max(-PCM_SCALE, Math.min(PCM_SCALE, sound[to] + Math.round((samples[offset + at] ?? 0) * level / scale * PCM_SCALE)))
      }
    }
  }
  return { sound, gain: scale * trackGain }
}
