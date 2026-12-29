import { bisectRight, noteRange, visibleSpans, type Box, type Note, type Scene, type Span } from '../scene'
import { STEADY_LEAD, STEADY_TRAIL, type SlotPainter } from '../slot'
import type { Context, Look } from '../look'
import { Bands, Beats, Wave } from '../sound'
import { Pen } from './pen'

export const BEATS = 4
const PULSE_FALL = 3.5

export const clamp = (value: number, low = 0, high = 1): number => Math.max(low, Math.min(high, value))
export const mix = (from: number, to: number, part: number): number => from + (to - from) * part
export const ease = (part: number): number => 1 - (1 - clamp(part)) ** 3

export function chance(seed: number, salt = 0): number {
  const value = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453
  return value - Math.floor(value)
}

export abstract class Variation implements SlotPainter {
  readonly box: Box
  readonly spans: readonly Span[]
  readonly steady = true
  protected readonly notes: readonly Note[]
  protected readonly bands: Bands
  protected readonly wave: Wave
  protected readonly beats: Beats
  protected readonly low: number
  protected readonly high: number
  private readonly starts: readonly number[]

  constructor(scene: Scene, box: Box) {
    this.box = box
    this.notes = scene.notes
    this.spans = visibleSpans(scene.notes, STEADY_LEAD, STEADY_TRAIL)
    this.bands = new Bands(scene.sound)
    this.wave = new Wave(scene.sound)
    this.beats = new Beats(scene.notes, scene.sound)
    this.starts = scene.notes.map((note) => note.start)
    const [low, high] = noteRange(scene.notes)
    this.low = low
    this.high = high
  }

  protected abstract draw(pen: Pen, moment: number): void

  paint(context: Context, look: Look, moment: number): void { this.draw(new Pen(context, look, moment, this.box), moment) }

  protected power(moment: number, from = 0, to = 1): number {
    const first = Math.floor(from * this.bands.count)
    const last = Math.max(first + 1, Math.floor(to * this.bands.count))
    let sum = 0
    for (let band = first; band < last; band++) sum += this.bands.at(moment, band)
    return sum / (last - first)
  }

  protected beat(moment: number): number { return this.beats.bar(moment) * BEATS }

  protected pulse(moment: number): number { return Math.exp(-(this.beat(moment) % 1) * PULSE_FALL) }

  protected latest(moment: number): number { return bisectRight(this.starts, moment) - 1 }

  protected sounding(moment: number): Note | null {
    const note = this.notes[this.latest(moment)]
    return note && moment < note.end ? note : null
  }

  protected height(midi: number): number { return clamp((midi - this.low) / (this.high - this.low)) }
}
