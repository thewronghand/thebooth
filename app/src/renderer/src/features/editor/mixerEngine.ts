import type { Api, MrMethod, PlaybackData, PreviewKeyRequest } from '@/lib/api'

export type TrackName = 'mr' | 'vocals' | 'guide' | 'original'
export interface TrackControls { db: number; enabled: boolean }
export interface PlaybackClock { readonly currentTime: number }

type Track = { buffer: AudioBuffer; gain: number; node: GainNode }
const MIX_TRACKS = ['mr', 'vocals', 'guide'] as const
const START_DELAY = 0.02
const linear = (db: number) => 10 ** (db / 20)

export class MixerEngine implements PlaybackClock {
  private readonly context = new AudioContext({ sampleRate: 44100 })
  private readonly master = this.context.createGain()
  private tracks = new Map<TrackName, Track>()
  private sources: AudioBufferSourceNode[] = []
  private trackSources = new Map<TrackName, AudioBufferSourceNode>()
  private previewGain: GainNode | null = null
  private controls: Record<TrackName, TrackControls> = {
    mr: { db: 0, enabled: true },
    vocals: { db: 0, enabled: true },
    guide: { db: -6, enabled: false },
    original: { db: 0, enabled: false }
  }
  private reduction = 1
  private offset = 0
  private startedAt = 0
  private running = false
  private closed = false
  private generation = 0
  private decodeQueue: Promise<void> = Promise.resolve()
  private loop: [number, number] | null = null
  private previewEnd = 0
  private preview = false
  onEnd: ((position: number, preview: boolean) => void) | null = null

  constructor() { this.master.connect(this.context.destination) }
  get duration(): number { return this.tracks.get('mr')?.buffer.duration ?? 0 }
  get currentTime(): number {
    return this.running ? this.positionAt(this.context.currentTime) : this.offset
  }
  private positionAt(moment: number): number {
    const time = this.offset + Math.max(0, moment - this.startedAt)
    if (this.loop && time >= this.loop[1]) return this.loop[0] + (time - this.loop[1]) % (this.loop[1] - this.loop[0])
    return Math.min(time, this.preview ? this.previewEnd : this.duration)
  }
  get playing(): boolean { return this.running }
  get previewing(): boolean { return this.preview }
  async activate(): Promise<void> { await this.context.resume() }

  private async decode(value: PlaybackData): Promise<{ buffer: AudioBuffer; gain: number }> {
    const gain = value.gain
    let data: ArrayBuffer | null = value.data
    value.data = new ArrayBuffer(0)
    try {
      const buffer = await this.context.decodeAudioData(data)
      if (this.closed) throw new Error('믹서가 닫혔습니다.')
      return { buffer, gain }
    } finally { data = null; void data }
  }
  private async serial<T>(task: () => Promise<T>): Promise<T> {
    const previous = this.decodeQueue
    let release!: () => void
    this.decodeQueue = new Promise<void>((resolve) => { release = resolve })
    await previous
    try { if (this.closed) throw new Error('믹서가 닫혔습니다.'); return await task() }
    finally { release() }
  }
  async loadTrack(api: Api, id: string, name: TrackName, method: MrMethod, signal: AbortSignal, semitones = 0): Promise<void> {
    const load = async () => {
      if (signal.aborted) return
      const decoded = await this.decode(await api.mixerTrack(id, name, method, signal, semitones))
      if (this.closed || signal.aborted) return
      this.install(name, decoded)
    }
    await (name === 'original' ? load() : this.serial(load))
  }
  async replaceTracks(api: Api, id: string, names: TrackName[], method: MrMethod, semitones: number, signal: AbortSignal): Promise<boolean> {
    return this.serial(async () => {
      const decoded: [TrackName, { buffer: AudioBuffer; gain: number }][] = []
      for (const name of names) {
        if (signal.aborted) return false
        decoded.push([name, await this.decode(await api.mixerTrack(id, name, method, signal, semitones))])
      }
      if (this.closed || signal.aborted) return false
      const when = this.nextStart()
      for (const [name, value] of decoded) this.install(name, value, when)
      return true
    })
  }
  private nextStart(): number { return Math.max(this.context.currentTime + START_DELAY, this.startedAt) }
  private install(name: TrackName, decoded: { buffer: AudioBuffer; gain: number }, when = this.nextStart()): void {
    const node = this.context.createGain()
    node.connect(name === 'original' ? this.context.destination : this.master)
    this.retire(name, when)
    this.removeTrack(name)
    this.tracks.set(name, { ...decoded, node })
    this.updateGains()
    if (this.running && !this.preview) {
      const source = this.context.createBufferSource()
      source.buffer = decoded.buffer; source.connect(node)
      if (this.loop) { source.loop = true; source.loopStart = this.loop[0]; source.loopEnd = this.loop[1] }
      if (name === 'mr') source.onended = this.endHandler(this.generation)
      this.trackSources.set(name, source); this.sources.push(source)
      source.start(when, this.positionAt(when))
    }
  }
  async loadPreview(api: Api, id: string, body: PreviewKeyRequest, signal: AbortSignal): Promise<{ buffer: AudioBuffer; gain: number; reduction: number }> {
    return this.serial(async () => {
      if (signal.aborted) throw new Error('미리듣기가 취소되었습니다.')
      const data = await api.previewKey(id, body, signal)
      const reduction = data.reduction ?? 0
      return { ...await this.decode(data), reduction }
    })
  }
  hasTrack(name: TrackName): boolean { return this.tracks.has(name) }
  private retire(name: TrackName, when: number): void {
    const source = this.trackSources.get(name); const node = this.tracks.get(name)?.node
    if (!source || !node) return
    source.onended = () => { source.disconnect(); node.disconnect(); this.sources = this.sources.filter((item) => item !== source) }
    source.stop(when)
    this.trackSources.delete(name); this.tracks.delete(name)
  }
  removeTrack(name: TrackName): void {
    const source = this.trackSources.get(name)
    if (source) {
      source.onended = null
      try { source.stop() } catch { /* 외부 제약: AudioBufferSourceNode.stop()은 시작하지 않은 소스에 InvalidStateError를 던진다. */ }
      source.disconnect()
      this.sources = this.sources.filter((item) => item !== source)
      this.trackSources.delete(name)
    }
    this.tracks.get(name)?.node.disconnect()
    this.tracks.delete(name)
  }
  setControls(controls: Record<TrackName, TrackControls>): void { this.controls = controls; this.updateGains() }
  setReduction(db: number): void { this.reduction = linear(db); this.updateGains() }
  private updateGains(): void {
    const audible = (name: TrackName) => this.controls[name].enabled && this.tracks.has(name)
    const share = audible('original') && MIX_TRACKS.some(audible) ? 0.5 : 1
    this.master.gain.value = this.reduction * share
    for (const [name, track] of this.tracks) {
      const { enabled, db } = this.controls[name]
      track.node.gain.value = enabled ? linear(db) * track.gain * (name === 'original' ? share : 1) : 0
    }
  }
  private stopSources(): void {
    this.generation += 1
    for (const source of this.sources) { source.onended = null; try { source.stop() } catch { /* 외부 제약: AudioBufferSourceNode.stop()은 시작하지 않은 소스에 InvalidStateError를 던진다. */ }; source.disconnect() }
    this.sources = []
    this.trackSources.clear()
    this.previewGain?.disconnect(); this.previewGain = null
  }
  pause(): number {
    const time = this.currentTime
    this.running = false; this.offset = time; this.stopSources()
    return time
  }
  seek(position: number): void { this.offset = Math.max(0, Math.min(position, this.duration)); this.preview = false; this.loop = null }
  setLoop(loop: [number, number] | null): number {
    const time = this.currentTime
    if (loop) loop = [loop[0], Math.min(loop[1], this.duration)]
    if (loop && loop[1] <= loop[0]) loop = null
    if ((!this.loop && !loop) || (this.loop && loop && this.loop[0] === loop[0] && this.loop[1] === loop[1])) return time
    if (!this.running || this.preview) return time
    if (loop && (time < loop[0] || time >= loop[1])) {
      this.startSources(loop[0], loop)
      return loop[0]
    }
    this.loop = loop; this.offset = time; this.startedAt = Math.max(this.context.currentTime, this.startedAt)
    for (const source of this.sources) { source.loop = loop !== null; if (loop) { source.loopStart = loop[0]; source.loopEnd = loop[1] } }
    return time
  }
  async play(position: number, loop: [number, number] | null = null): Promise<void> {
    if (!this.tracks.has('mr') || !this.tracks.has('vocals')) throw new Error('믹서가 아직 준비되지 않았습니다.')
    if (this.closed) return
    const requested = this.generation
    await this.context.resume()
    if (this.closed || requested !== this.generation) return
    this.startSources(position, loop)
  }
  private endHandler(generation: number): () => void {
    return () => {
      if (generation !== this.generation || !this.running || this.loop) return
      this.running = false; this.offset = this.duration; this.stopSources(); this.onEnd?.(this.offset, false)
    }
  }
  private startSources(position: number, loop: [number, number] | null): void {
    if (loop) loop = [loop[0], Math.min(loop[1], this.duration)]
    if (loop && loop[1] <= loop[0]) loop = null
    this.stopSources(); this.preview = false; this.loop = loop
    this.offset = Math.max(0, Math.min(position, this.duration))
    if (this.offset >= this.duration) this.offset = 0
    if (loop && (this.offset < loop[0] || this.offset >= loop[1])) this.offset = loop[0]
    this.startedAt = this.context.currentTime + START_DELAY; this.running = true
    const generation = this.generation
    for (const [name, track] of this.tracks) {
      const source = this.context.createBufferSource(); source.buffer = track.buffer
      source.connect(track.node)
      if (loop) { source.loop = true; source.loopStart = loop[0]; source.loopEnd = loop[1] }
      if (name === 'mr') source.onended = this.endHandler(generation)
      this.sources.push(source); this.trackSources.set(name, source); source.start(this.startedAt, this.offset)
    }
  }
  async playPreview(preview: { buffer: AudioBuffer; gain: number; reduction: number }, start: number): Promise<void> {
    const requested = this.generation
    await this.context.resume()
    if (this.closed || requested !== this.generation) return
    this.stopSources(); this.loop = null; this.preview = true; this.offset = start
    this.previewEnd = start + preview.buffer.duration
    this.startedAt = this.context.currentTime + START_DELAY; this.running = true
    const source = this.context.createBufferSource(); const gain = this.context.createGain()
    source.buffer = preview.buffer; gain.gain.value = preview.gain * linear(preview.reduction); source.connect(gain); gain.connect(this.context.destination)
    this.previewGain = gain
    const generation = this.generation
    source.onended = () => {
      gain.disconnect()
      if (generation !== this.generation || !this.running) return
      this.running = false; this.offset = this.previewEnd; this.preview = false; this.stopSources(); this.onEnd?.(this.offset, true)
    }
    this.sources.push(source); source.start(this.startedAt)
  }
  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true; this.running = false; this.stopSources()
    for (const track of this.tracks.values()) track.node.disconnect()
    this.tracks.clear(); this.master.disconnect(); this.onEnd = null
    await this.context.close()
  }
}
