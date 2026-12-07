import type { PlaybackData } from '@/lib/api'

type Entry = { buffer: AudioBuffer; gain: number }

export class TasteEngine {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private buffers = new Map<string, Entry>()
  private loading = new Map<string, Promise<number>>()
  private source: AudioBufferSourceNode | null = null
  private node: GainNode | null = null
  private key: string | null = null
  private offset = 0
  private startedAt = 0
  private running = false
  private looping = false
  private closed = false
  private generation = 0
  private scheduled: number | null = null
  onEnd: (() => void) | null = null

  private audio(): AudioContext {
    if (this.closed) throw new Error('맛보기 재생기가 닫혔습니다.')
    if (!this.context) {
      this.context = new AudioContext({ sampleRate: 44100 })
      this.master = this.context.createGain()
      this.master.connect(this.context.destination)
    }
    return this.context
  }
  get playing(): boolean { return this.running }
  get position(): number {
    if (this.scheduled !== null) return this.scheduled
    const entry = this.key ? this.buffers.get(this.key) : undefined
    if (!this.running || !this.context || !entry) return this.offset
    const time = this.offset + Math.max(0, this.context.currentTime - this.startedAt)
    const duration = entry.buffer.duration
    if (duration <= 0) return 0
    return this.looping ? time % duration : Math.min(time, duration)
  }
  has(key: string): boolean { return this.buffers.has(key) }

  async load(key: string, fetch: () => Promise<PlaybackData>): Promise<number> {
    const done = this.buffers.get(key)
    if (done) return done.gain
    const pending = this.loading.get(key)
    if (pending) return pending
    const task = (async () => {
      const value = await fetch()
      let data: ArrayBuffer | null = value.data
      value.data = new ArrayBuffer(0)
      const buffer = await this.audio().decodeAudioData(data)
      data = null; void data
      if (this.closed) throw new Error('맛보기 재생기가 닫혔습니다.')
      this.buffers.set(key, { buffer, gain: value.gain })
      return value.gain
    })()
    this.loading.set(key, task)
    try { return await task } finally { this.loading.delete(key) }
  }
  release(keep: readonly string[]): void {
    for (const key of [...this.buffers.keys()]) if (!keep.includes(key) && !(this.running && key === this.key)) this.buffers.delete(key)
  }
  private stopSource(): void {
    this.generation += 1
    if (this.source) { this.source.onended = null; try { this.source.stop() } catch { /* 외부 제약: AudioBufferSourceNode.stop()은 시작하지 않은 소스에 InvalidStateError를 던진다. */ } this.source.disconnect() }
    this.node?.disconnect()
    this.source = null; this.node = null
  }
  async start(key: string, position: number, loop: boolean, attenuation: number): Promise<void> {
    const context = this.audio()
    const requested = ++this.generation
    this.looping = loop
    this.scheduled = Math.max(0, position)
    try { await context.resume() } catch (reason) {
      if (requested === this.generation) this.scheduled = null
      throw reason
    }
    if (this.closed || requested !== this.generation) return
    this.scheduled = null
    const entry = this.buffers.get(key)
    if (!entry || !this.master) return
    this.stopSource()
    const duration = entry.buffer.duration
    loop = this.looping
    this.key = key
    this.offset = position >= duration || position < 0 ? 0 : position
    const now = context.currentTime
    this.master.gain.cancelScheduledValues(now)
    this.master.gain.setValueAtTime(attenuation, now)
    const node = context.createGain(); node.gain.value = entry.gain; node.connect(this.master)
    const source = context.createBufferSource(); source.buffer = entry.buffer; source.connect(node)
    source.loop = loop; source.loopStart = 0; source.loopEnd = duration
    const generation = this.generation
    source.onended = () => {
      if (generation !== this.generation || !this.running) return
      this.running = false; this.offset = 0; this.stopSource(); this.onEnd?.()
    }
    this.startedAt = now + 0.02; this.running = true
    this.source = source; this.node = node
    source.start(this.startedAt, this.offset)
  }
  stop(): number {
    const time = this.position
    this.scheduled = null
    this.running = false; this.offset = time; this.stopSource()
    return time
  }
  setLoop(loop: boolean): void {
    if (this.looping === loop) return
    if (this.running && this.context && this.scheduled === null) {
      this.offset = this.position
      this.startedAt = Math.max(this.context.currentTime, this.startedAt)
    }
    this.looping = loop
    if (this.source) { this.source.loop = loop; this.source.loopStart = 0; this.source.loopEnd = this.source.buffer?.duration ?? 0 }
  }
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true; this.running = false; this.scheduled = null; this.stopSource()
    this.buffers.clear(); this.onEnd = null
    this.master?.disconnect(); this.master = null
    const context = this.context; this.context = null
    await context?.close()
  }
}
