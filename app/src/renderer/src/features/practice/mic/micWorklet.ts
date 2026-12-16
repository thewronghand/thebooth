import { PitchTracker } from '@/features/practice/scoring/pitch'
import { MIC_PROCESSOR, type MicCommand, type MicMessage } from './messages'

const QUANTUM = 128

class MicProcessor extends AudioWorkletProcessor {
  private command: MicCommand = 'listen'
  private readonly silence = new Float32Array(QUANTUM)
  private readonly tracker = new PitchTracker(sampleRate, (frame) => { if (this.command === 'listen') this.send({ kind: 'pitch', frame }) })

  constructor() {
    super()
    this.port.onmessage = ({ data }: MessageEvent<MicCommand>) => { this.command = data }
  }
  process([input]: Float32Array[][]): boolean {
    const samples = input[0] ?? this.silence
    this.tracker.push(samples, (currentFrame + samples.length - 1) / sampleRate)
    if (this.command === 'record') this.send({ kind: 'samples', at: currentFrame, samples: samples.slice() })
    return this.command !== 'stop'
  }
  private send(message: MicMessage): void { this.port.postMessage(message) }
}
registerProcessor(MIC_PROCESSOR, MicProcessor)
