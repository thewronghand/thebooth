import { PitchTracker } from '@/features/practice/scoring/pitch'
import { MIC_PROCESSOR, RECORDED_CHANNELS, SOUND_FRAMES, type MicCommand, type MicMessage } from './messages'

const QUANTUM = 128
const PEAK = 32767

class MicProcessor extends AudioWorkletProcessor {
  private command: MicCommand = 'listen'
  private readonly silence = new Float32Array(QUANTUM)
  private readonly tracker = new PitchTracker(sampleRate, (frame) => { if (this.command === 'listen') this.send({ kind: 'pitch', frame }) })
  private pcm = new Int16Array(SOUND_FRAMES * RECORDED_CHANNELS)
  private filled = 0

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<MicCommand>) => { this.command = data }
  }
  process([voice, played]: Float32Array[][]): boolean {
    const samples = voice[0] ?? this.silence
    this.tracker.push(samples, (currentFrame + samples.length - 1) / sampleRate)
    if (this.command === 'record') this.send({ kind: 'samples', at: currentFrame, samples: samples.slice() })
    if (this.command === 'listen') this.keep(samples, played[0] ?? this.silence, played[1] ?? played[0] ?? this.silence)
    else this.filled = 0
    return this.command !== 'stop'
  }
  private keep(...channels: [Float32Array, Float32Array, Float32Array]): void {
    for (let index = 0; index < QUANTUM; index += 1) {
      for (const channel of channels) this.pcm[this.filled++] = Math.max(-1, Math.min(1, channel[index])) * PEAK
    }
    if (this.filled < this.pcm.length) return
    const { pcm } = this
    this.pcm = new Int16Array(SOUND_FRAMES * RECORDED_CHANNELS)
    this.filled = 0
    this.send({ kind: 'sound', sound: { at: currentFrame + QUANTUM - SOUND_FRAMES, pcm } }, [pcm.buffer])
  }
  private send(message: MicMessage, transfer: Transferable[] = []): void { this.port.postMessage(message, transfer) }
}
registerProcessor(MIC_PROCESSOR, MicProcessor)
