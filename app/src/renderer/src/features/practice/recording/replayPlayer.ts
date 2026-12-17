import { interval } from '@/lib/scheduler'
import { RECORDED_RATE } from './songRecorder'

const PART_SECONDS = 5
const AHEAD_SECONDS = 12
const LEAD_SECONDS = 0.05
const FADE_SECONDS = 0.02
const TICK_MS = 500
const PCM_SCALE = 32767

export type ReplayTrack = 'backing' | 'voice'
export interface ReplaySource {
  duration: number
  gains: Record<ReplayTrack, number>
  read: (track: ReplayTrack, frame: number, frames: number, signal: AbortSignal) => Promise<ArrayBuffer>
}
const CHANNELS: Record<ReplayTrack, number> = { backing: 2, voice: 1 }
const TRACKS: ReplayTrack[] = ['backing', 'voice']
interface Run { startedAt: number; offset: number; loaded: number; loading: boolean; levels: GainNode[]; sources: Set<AudioBufferSourceNode>; stop: AbortController }

const linear = (db: number) => 10 ** (db / 20)

export class ReplayPlayer {
  onEnd: (() => void) | null = null
  onError: ((reason: unknown) => void) | null = null
  private readonly context = new AudioContext({ sampleRate: RECORDED_RATE })
  private readonly output = new GainNode(this.context)
  private readonly mixers: Record<ReplayTrack, GainNode>
  private run: Run | null = null
  private offset = 0

  constructor(private readonly source: ReplaySource, voiceDb: number) {
    this.mixers = { backing: new GainNode(this.context, { gain: source.gains.backing }), voice: new GainNode(this.context) }
    for (const track of TRACKS) this.mixers[track].connect(this.output)
    this.output.connect(this.context.destination)
    this.setVoice(voiceDb)
  }
  get currentTime(): number {
    if (!this.run) return this.offset
    const heard = this.run.offset + this.context.currentTime - this.context.outputLatency - this.run.startedAt
    return Math.max(this.run.offset, Math.min(this.source.duration, heard))
  }
  setVoice(db: number): void {
    const { backing, voice } = this.source.gains
    const loud = voice * linear(db)
    this.mixers.voice.gain.setTargetAtTime(loud, this.context.currentTime, FADE_SECONDS)
    this.output.gain.setTargetAtTime(1 / Math.max(1, backing + loud), this.context.currentTime, FADE_SECONDS)
  }
  async play(position: number): Promise<void> {
    this.pause()
    const offset = position >= this.source.duration ? 0 : Math.max(0, position)
    const levels = TRACKS.map((track) => {
      const level = new GainNode(this.context, { gain: 0 })
      level.connect(this.mixers[track])
      return level
    })
    const run: Run = { startedAt: Infinity, offset, loaded: offset, loading: false, levels, sources: new Set(), stop: new AbortController() }
    this.offset = offset
    this.run = run
    await this.context.resume()
    await this.load(run)
    if (this.run !== run) return
    interval(() => { void this.load(run) }, TICK_MS, run.stop.signal)
  }
  pause(): number {
    const { run } = this
    if (!run) return this.offset
    this.offset = this.currentTime
    this.run = null
    run.stop.abort()
    const now = this.context.currentTime
    for (const { gain } of run.levels) { gain.cancelAndHoldAtTime(now); gain.linearRampToValueAtTime(0, now + FADE_SECONDS) }
    for (const node of run.sources) node.stop(now + FADE_SECONDS)
    return this.offset
  }
  seek(position: number): void { this.offset = Math.max(0, Math.min(this.source.duration, position)) }
  async close(): Promise<void> {
    this.onEnd = null
    this.pause()
    await this.context.close()
  }

  private async load(run: Run): Promise<void> {
    if (run.loading) return
    run.loading = true
    try {
      while (this.run === run && run.loaded < this.source.duration && run.loaded - this.currentTime < AHEAD_SECONDS) {
        const frame = Math.round(run.loaded * RECORDED_RATE)
        const frames = Math.min(PART_SECONDS * RECORDED_RATE, Math.round(this.source.duration * RECORDED_RATE) - frame)
        if (frames <= 0) { run.loaded = this.source.duration; break }
        const parts = await Promise.all(TRACKS.map((track) => this.source.read(track, frame, frames, run.stop.signal)))
        if (this.run !== run) return
        this.schedule(run, frame, frames, parts)
      }
    } catch (reason) {
      if (this.run !== run) return
      this.pause()
      this.onError?.(reason)
    } finally { run.loading = false }
  }
  private schedule(run: Run, frame: number, frames: number, parts: ArrayBuffer[]): void {
    const { currentTime } = this.context
    if (run.startedAt === Infinity) {
      run.startedAt = currentTime + LEAD_SECONDS
      for (const { gain } of run.levels) { gain.setValueAtTime(0, run.startedAt); gain.linearRampToValueAtTime(1, run.startedAt + FADE_SECONDS) }
    }
    const planned = run.startedAt + frame / RECORDED_RATE - run.offset
    const when = Math.max(planned, currentTime + LEAD_SECONDS)
    run.startedAt += when - planned
    run.loaded = (frame + frames) / RECORDED_RATE
    parts.forEach((part, index) => {
      const node = new AudioBufferSourceNode(this.context, { buffer: this.bufferOf(part, CHANNELS[TRACKS[index]], frames) })
      node.connect(run.levels[index])
      node.onended = () => {
        node.disconnect()
        run.sources.delete(node)
        if (this.run !== run || run.sources.size > 0 || run.loaded < this.source.duration) return
        this.pause()
        this.offset = this.source.duration
        this.onEnd?.()
      }
      run.sources.add(node)
      node.start(when)
    })
  }
  private bufferOf(part: ArrayBuffer, channels: number, frames: number): AudioBuffer {
    const pcm = new Int16Array(part)
    const buffer = new AudioBuffer({ length: frames, numberOfChannels: channels, sampleRate: RECORDED_RATE })
    for (let channel = 0; channel < channels; channel += 1) {
      const samples = buffer.getChannelData(channel)
      for (let index = 0; index < frames; index += 1) samples[index] = (pcm[index * channels + channel] ?? 0) / PCM_SCALE
    }
    return buffer
  }
}
