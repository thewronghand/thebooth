import type { PlaybackData } from '@/lib/api'

type Entry = { buffer: AudioBuffer; gain: number }

/**
 * 맛보기 재생기의 Web Audio 부분. 무엇을 언제 재생할지는 `tastePlayer.ts`의 상태 기계가 정하고,
 * 이 클래스는 그 결과(start·stop·setLoop·release·close)만 실행한다.
 *
 * 감쇠: `start`에 넘어온 값을 옛 소스를 멈춘 뒤 새 소스 시작 전(약 20ms 무음 틈)에
 * `cancelScheduledValues` + `setValueAtTime`으로 확정한다 — 새 소스의 첫 샘플부터 클리핑이 없다.
 * (램프는 시작 뒤에도 덜 내려가 있어 클리핑되고, 옛 소리는 이미 끊겨 들리는 효과도 없어 쓰지 않는다.)
 * 어떤 값을 넘길지(같은 key 재시작은 유지, 다른 key는 최대 배율로)는 상태 기계의 정책이다.
 */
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
  /** resume을 기다리는 시작의 예약 위치. 그동안 `position`은 이 값을 돌려준다. */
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
  /** 지금 소스 안의 위치(초). 반복 중이면 한 바퀴 돌 때마다 0부터. */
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

  /** 받아서 디코드하고 배율을 돌려준다. 같은 key를 겹쳐 부르면 한 번만 받는다. */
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
  /** `keep`에 없는 버퍼를 놓는다. 지금 재생 중인 버퍼는 남긴다. */
  release(keep: readonly string[]): void {
    for (const key of [...this.buffers.keys()]) if (!keep.includes(key) && !(this.running && key === this.key)) this.buffers.delete(key)
  }
  private stopSource(): void {
    this.generation += 1
    if (this.source) { this.source.onended = null; try { this.source.stop() } catch { /* 이미 멈춤 */ } this.source.disconnect() }
    this.node?.disconnect()
    this.source = null; this.node = null
  }
  /**
   * 지금 소스를 멈추고 `key`를 `position`부터 재생한다. resume을 기다리는 사이 `stop`이 오면
   * (세대가 바뀌므로) 시작하지 않는다.
   */
  async start(key: string, position: number, loop: boolean, attenuation: number): Promise<void> {
    const context = this.audio()
    const requested = ++this.generation
    // 반복은 지금 값으로 저장하고, resume 사이 setLoop로 바뀌면 그 최신 값을 쓴다.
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
  /** 반복은 지금 소스의 loop만 바꾼다 — 다시 시작하지 않아 끊김이 없고 위치·감쇠도 그대로다. */
  setLoop(loop: boolean): void {
    if (this.looping === loop) return
    if (this.running && this.context && this.scheduled === null) {
      // 이미 한 바퀴 돈 뒤 반복을 끄면 위치 계산이 끝으로 튀지 않게 지금 위치를 새 기준으로 잡는다.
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
