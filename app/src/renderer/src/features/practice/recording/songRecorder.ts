import type { HeardSpan } from '@/features/practice/engine/practiceEngine'
import { RECORDED_CHANNELS, type RecordedSound } from '@/features/practice/mic/messages'

export const RECORDED_RATE = 44100
const PART_SAMPLES = RECORDED_RATE * RECORDED_CHANNELS
const JOIN_SECONDS = 0.002

export interface Take { frame: number; frames: number; position: number; semitones: number; vocals: boolean }
export interface Recording { id: string; takes: Take[] }
export interface RecordingSink {
  start: () => Promise<string>
  append: (id: string, part: Uint8Array<ArrayBuffer>) => Promise<void>
  discard: (id: string) => Promise<void>
}
type HeardBetween = (start: number, end: number) => HeardSpan[]

export class SongRecorder {
  private readonly takes: Take[] = []
  private waiting: Int16Array<ArrayBuffer>[] = []
  private waitingSamples = 0
  private frames = 0
  private id: string | null = null
  private writing: Promise<void> = Promise.resolve()
  private closed = false
  private failed = false

  constructor(private readonly sink: RecordingSink, private readonly onFailure: () => void) {}

  get empty(): boolean { return this.failed || this.takes.length === 0 }

  add({ at, pcm }: RecordedSound, delay: number, heardBetween: HeardBetween): void {
    if (this.closed) return
    const start = at / RECORDED_RATE - delay
    const length = pcm.length / RECORDED_CHANNELS
    const spans = heardBetween(start, start + length / RECORDED_RATE)
    if (spans.length === 0) return
    for (const { from, until, position, semitones, vocals } of spans) {
      const first = Math.round((from - start) * RECORDED_RATE)
      const frames = Math.round((until - start) * RECORDED_RATE) - first
      if (frames > 0) this.join({ frame: this.frames + first, frames, position, semitones, vocals })
    }
    this.frames += length
    this.waiting.push(pcm)
    this.waitingSamples += pcm.length
    if (this.waitingSamples >= PART_SAMPLES) this.write()
  }
  async finish(): Promise<Recording | null> {
    this.closed = true
    this.write()
    await this.writing
    return this.id === null || this.takes.length === 0 ? null : { id: this.id, takes: this.takes }
  }
  async discard(): Promise<void> {
    this.closed = true
    this.waiting = []
    await this.writing.catch(() => {})
    if (this.id !== null) await this.sink.discard(this.id)
  }

  private join(next: Take): void {
    const last = this.takes.at(-1)
    const continues = last && last.frame + last.frames === next.frame && last.semitones === next.semitones && last.vocals === next.vocals
      && Math.abs(last.position + last.frames / RECORDED_RATE - next.position) < JOIN_SECONDS
    if (continues) last.frames += next.frames
    else this.takes.push(next)
  }
  private write(): void {
    if (this.waitingSamples === 0) return
    const joined = new Int16Array(this.waitingSamples)
    let offset = 0
    for (const pcm of this.waiting) { joined.set(pcm, offset); offset += pcm.length }
    this.waiting = []
    this.waitingSamples = 0
    this.writing = this.writing.then(async () => {
      this.id ??= await this.sink.start()
      await this.sink.append(this.id, new Uint8Array(joined.buffer))
    })
    this.writing.catch(() => {
      if (this.closed) return
      this.closed = true
      this.failed = true
      this.onFailure()
    })
  }
}
