import type { PlaybackData } from '@/lib/api'

export interface PreviewClip { buffer: AudioBuffer; gain: number }

const linear = (db: number) => 10 ** (db / 20)

export class GuidePreviewPlayer {
  private context: AudioContext | null = null
  private source: AudioBufferSourceNode | null = null
  private node: GainNode | null = null
  private closed = false
  private generation = 0

  private audio(): AudioContext {
    if (this.closed) throw new Error('미리듣기 재생기가 닫혔습니다.')
    this.context ??= new AudioContext({ sampleRate: 44100 })
    return this.context
  }

  async decode(value: PlaybackData): Promise<PreviewClip> {
    let data: ArrayBuffer | null = value.data
    value.data = new ArrayBuffer(0)
    try {
      const buffer = await this.audio().decodeAudioData(data)
      return { buffer, gain: value.gain * linear(value.reduction ?? 0) }
    } finally { data = null; void data }
  }

  async start(clip: PreviewClip, onEnd: () => void): Promise<boolean> {
    this.stop()
    const generation = this.generation
    const context = this.audio()
    await context.resume()
    if (this.closed || generation !== this.generation) return false
    const node = context.createGain(); node.gain.value = clip.gain; node.connect(context.destination)
    const source = context.createBufferSource(); source.buffer = clip.buffer; source.connect(node)
    source.onended = () => { if (this.source !== source) return; this.release(); onEnd() }
    this.source = source; this.node = node
    source.start()
    return true
  }

  stop(): void {
    this.generation += 1
    if (this.source) {
      this.source.onended = null
      try { this.source.stop() } catch { /* 외부 제약: AudioBufferSourceNode.stop()은 시작하지 않은 소스에 InvalidStateError를 던진다. */ }
    }
    this.release()
  }

  private release(): void {
    this.source?.disconnect(); this.node?.disconnect()
    this.source = null; this.node = null
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.stop(); this.closed = true
    const context = this.context; this.context = null
    await context?.close()
  }
}
