import createStretch, { type StretchNode } from 'signalsmith-stretch'
import { timeout } from '@/lib/scheduler'
import { Fader } from './fader'
import { guideReferenceLevel, guideTrack, type GuideNote } from './guide'

export const MAX_SEMITONES = 12
const MESSAGE_LEAD = 0.04
const GATE_SECONDS = 0.01
const FADE_LEAD = 0.01
const SWAP_SECONDS = 0.03
const STRETCH_PEAK_GROWTH = 1.25
const HISTORY_SECONDS = 10

export interface PracticeTrack { buffer: AudioBuffer; gain: number }
export interface PracticeSource {
  mr: PracticeTrack
  vocals: PracticeTrack
  notes: readonly GuideNote[]
  guideDb: number
}
export interface PracticeTuning { restVocals?: boolean }
export interface PracticeOptions { semitones: number; vocals: boolean; guide: boolean }

export interface Heard { position: number; semitones: number }
export interface HeardSpan extends Heard { from: number; until: number; vocals: boolean }
interface Stretch { from: number; until: number; offset: number; semitones: number; vocals: boolean }

interface GuideVoice { source: AudioBufferSourceNode; fade: Fader }

const linear = (db: number) => 10 ** (db / 20)
const channelsOf = (buffer: AudioBuffer) => Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel))

export function clampSemitones(value: number): number {
  return Math.max(-MAX_SEMITONES, Math.min(MAX_SEMITONES, Math.round(value)))
}

function mixPeak(mr: PracticeTrack, vocals: PracticeTrack, guide: Float32Array | null, guideGain: number): number {
  const voices = channelsOf(vocals.buffer)
  let peak = 0
  channelsOf(mr.buffer).forEach((channel, position) => {
    const voice = voices[position % voices.length]
    for (let index = 0; index < channel.length; index += 1) {
      const value = Math.abs(channel[index] * mr.gain + (voice[index] ?? 0) * vocals.gain + (guide?.[index] ?? 0) * guideGain)
      if (value > peak) peak = value
    }
  })
  return peak
}

async function stretchOf(context: AudioContext, buffer: AudioBuffer): Promise<StretchNode> {
  // 외부 제약: signalsmith-stretch 워클릿은 멈춰 있을 때 입력 목록을 읽으므로 쓰지 않는 입력도 하나 있어야 한다.
  const node = await createStretch(context, { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] })
  const channels = channelsOf(buffer).map((channel) => channel.slice())
  await node.addBuffers(channels, channels.map((channel) => channel.buffer))
  return node
}

export class PracticeEngine {
  readonly duration: number
  onEnd: (() => void) | null = null
  readonly output: GainNode
  private readonly gate: Fader
  private readonly vocalFade: Fader
  private readonly guideGain: GainNode
  private readonly length: number
  readonly notes: readonly GuideNote[]
  private readonly guideLevel: number
  private readonly vocalLevel: number
  private guideTrack: { semitones: number; buffer: AudioBuffer } | null = null
  private guide: GuideVoice | null = null
  private ending: ConstantSourceNode | null = null
  private offset = 0
  private startedAt = 0
  private running = false
  private closed = false
  private closing: Promise<void> | null = null
  private silentAt = 0
  private generation = 0
  private history: Stretch[] = []

  static async create(context: AudioContext, source: PracticeSource, options: PracticeOptions, { restVocals = false }: PracticeTuning = {}): Promise<PracticeEngine> {
    const stretches = await Promise.all([stretchOf(context, source.mr.buffer), stretchOf(context, source.vocals.buffer)])
    return new PracticeEngine(context, source, options, stretches, await stretches[0].latency(), restVocals)
  }

  private constructor(
    readonly context: AudioContext,
    source: PracticeSource,
    private readonly options: PracticeOptions,
    private readonly stretches: StretchNode[],
    private readonly latency: number,
    private readonly restVocals: boolean
  ) {
    const { mr, vocals, notes, guideDb } = source
    this.duration = mr.buffer.duration
    this.length = mr.buffer.length
    this.notes = notes
    this.guideLevel = notes.length ? guideReferenceLevel(notes, channelsOf(vocals.buffer), context.sampleRate) * vocals.gain : 0
    const guide = notes.length ? guideTrack(notes, this.length, 0, context.sampleRate, this.guideLevel) : null
    this.output = new GainNode(context, { gain: 1 / Math.max(1, mixPeak(mr, vocals, guide, linear(guideDb)) * STRETCH_PEAK_GROWTH) })
    this.gate = new Fader(context, 0)
    this.vocalFade = new Fader(context, options.vocals ? vocals.gain : 0)
    this.guideGain = new GainNode(context, { gain: linear(guideDb) })
    this.vocalLevel = vocals.gain
    stretches[0].connect(new GainNode(context, { gain: mr.gain })).connect(this.gate.node)
    stretches[1].connect(this.vocalFade.node).connect(this.gate.node)
    this.guideGain.connect(this.gate.node)
    this.gate.node.connect(this.output).connect(context.destination)
  }

  get playing(): boolean { return this.running }
  get semitones(): number { return this.options.semitones }
  get currentTime(): number {
    if (!this.running) return this.offset
    return Math.min(this.duration, Math.max(this.offset, this.positionAt(this.context.currentTime - this.context.outputLatency)))
  }
  heardAt(moment: number): Heard | null {
    const stretch = this.history.filter(({ from, until }) => from <= moment && moment < until).at(-1)
    if (!stretch) return null
    const position = stretch.offset + moment - stretch.from
    return position < this.duration ? { position, semitones: stretch.semitones } : null
  }
  heardBetween(start: number, end: number): HeardSpan[] {
    return this.history.flatMap((stretch) => {
      const from = Math.max(start, stretch.from)
      const until = Math.min(end, stretch.until, stretch.from + this.duration - stretch.offset)
      return until > from ? [{ from, until, position: stretch.offset + from - stretch.from, semitones: stretch.semitones, vocals: stretch.vocals }] : []
    })
  }
  private positionAt(moment: number): number { return this.offset + moment - this.startedAt }

  async play(position: number): Promise<void> {
    const requested = ++this.generation
    await this.context.resume()
    if (this.closed || requested !== this.generation) return
    this.start(position)
  }
  pause(): number {
    this.generation += 1
    if (this.running) {
      this.offset = this.currentTime
      this.halt()
    }
    return this.offset
  }
  seek(position: number): void {
    const target = Math.max(0, Math.min(position, this.duration))
    if (this.running) this.start(target)
    else this.offset = target
  }
  setSemitones(value: number): void {
    const semitones = clampSemitones(value)
    if (semitones === this.options.semitones) return
    this.options.semitones = semitones
    if (!this.running) return
    const guide = this.options.guide ? this.guideBuffer() : null
    if (this.context.currentTime < this.startedAt) { this.start(this.offset); return }
    const when = this.context.currentTime + MESSAGE_LEAD + this.latency / 2
    this.schedule(when, this.positionAt(when))
    this.remember(when, this.positionAt(when), when)
    if (guide) this.swapGuide(guide, when)
  }
  setVocals(on: boolean): void {
    this.options.vocals = on
    if (this.running) this.rememberVocals()
    if (this.restVocals && this.running) { this.turnVocals(on); return }
    this.vocalFade.fadeTo(on ? this.vocalLevel : 0, this.context.currentTime + FADE_LEAD, SWAP_SECONDS)
  }
  setGuide(on: boolean): void {
    this.options.guide = on
    if (!this.running) return
    if (!on) { this.stopGuide(this.context.currentTime + FADE_LEAD); return }
    const buffer = this.guideBuffer()
    if (buffer) this.swapGuide(buffer, Math.max(this.startedAt, this.context.currentTime + FADE_LEAD))
  }
  close(): Promise<void> {
    this.closing ??= this.shutDown()
    return this.closing
  }

  private async shutDown(): Promise<void> {
    this.closed = true
    this.onEnd = null
    this.pause()
    await this.silence()
    for (const node of this.stretches) node.disconnect()
    this.output.disconnect()
    this.guideTrack = null
    await this.context.close()
  }
  private silence(): Promise<void> {
    const remaining = this.silentAt + this.context.outputLatency - this.context.currentTime
    return remaining > 0 ? new Promise((resolve) => { timeout(resolve, (remaining + FADE_LEAD) * 1000) }) : Promise.resolve()
  }
  private start(position: number): void {
    const guide = this.options.guide ? this.guideBuffer() : null
    const now = this.context.currentTime
    const preroll = this.latency / 2
    this.generation += 1
    this.offset = position >= this.duration ? 0 : Math.max(0, position)
    this.startedAt = now + MESSAGE_LEAD + this.latency / 2 + preroll
    this.running = true
    this.remember(this.startedAt, this.offset, now - this.context.outputLatency)
    this.gate.fadeTo(0, now + FADE_LEAD, GATE_SECONDS)
    this.gate.fadeTo(1, this.startedAt - GATE_SECONDS, GATE_SECONDS)
    this.schedule(this.startedAt - preroll, this.offset - preroll)
    this.stopGuide(now + FADE_LEAD)
    if (guide) this.swapGuide(guide, this.startedAt)
    this.finishAt(this.startedAt + this.duration - this.offset)
  }
  private halt(): void {
    const start = this.context.currentTime + FADE_LEAD
    this.running = false
    this.cutHistory(this.context.currentTime - this.context.outputLatency)
    this.silentAt = start + GATE_SECONDS
    this.gate.fadeTo(0, start, GATE_SECONDS)
    for (const node of this.stretches) void node.schedule({ active: false, output: this.silentAt })
    this.stopGuide(start)
    this.clearEnding()
  }
  private remember(from: number, offset: number, cut: number): void {
    this.cutHistory(cut)
    this.history.push({ from, until: Infinity, offset, semitones: this.options.semitones, vocals: this.options.vocals })
  }
  private rememberVocals(): void {
    const from = Math.max(this.startedAt, this.context.currentTime)
    this.remember(from, this.positionAt(from), from)
  }
  private cutHistory(cut: number): void {
    const oldest = this.context.currentTime - HISTORY_SECONDS
    this.history = this.history
      .map((stretch) => ({ ...stretch, until: Math.min(stretch.until, cut) }))
      .filter((stretch) => stretch.until > stretch.from && stretch.until > oldest)
  }
  private turnVocals(on: boolean): void {
    const node = this.stretches[1]
    if (this.context.currentTime < this.startedAt) {
      if (!on) void node.schedule({ active: false, output: this.context.currentTime })
      this.vocalFade.fadeTo(on ? this.vocalLevel : 0, this.context.currentTime + FADE_LEAD, SWAP_SECONDS)
      this.start(this.offset)
      return
    }
    if (!on) {
      const start = this.context.currentTime + FADE_LEAD
      this.vocalFade.fadeTo(0, start, SWAP_SECONDS)
      void node.schedule({ active: false, output: start + SWAP_SECONDS })
      return
    }
    const when = this.context.currentTime + MESSAGE_LEAD + this.latency / 2
    void node.schedule({ active: true, rate: 1, output: when, input: this.positionAt(when), semitones: this.options.semitones })
    this.vocalFade.fadeTo(this.vocalLevel, when + this.latency / 2, SWAP_SECONDS)
  }
  private schedule(output: number, input: number): void {
    const resting = this.restVocals && !this.options.vocals
    for (const node of resting ? this.stretches.slice(0, 1) : this.stretches) void node.schedule({ active: true, rate: 1, output, input, semitones: this.options.semitones })
  }
  private finishAt(moment: number): void {
    this.clearEnding()
    const ending = new ConstantSourceNode(this.context, { offset: 0 })
    ending.connect(this.output)
    ending.onended = () => {
      if (this.ending !== ending) return
      this.halt()
      this.offset = this.duration
      this.onEnd?.()
    }
    ending.start()
    ending.stop(moment + this.context.outputLatency)
    this.ending = ending
  }
  private clearEnding(): void {
    const ending = this.ending
    this.ending = null
    if (!ending) return
    ending.onended = null
    ending.stop()
    ending.disconnect()
  }
  private guideBuffer(): AudioBuffer | null {
    if (this.notes.length === 0) return null
    const { semitones } = this.options
    if (this.guideTrack?.semitones !== semitones) {
      const buffer = new AudioBuffer({ length: this.length, numberOfChannels: 1, sampleRate: this.context.sampleRate })
      buffer.copyToChannel(guideTrack(this.notes, this.length, semitones, this.context.sampleRate, this.guideLevel), 0)
      this.guideTrack = { semitones, buffer }
    }
    return this.guideTrack.buffer
  }
  private swapGuide(buffer: AudioBuffer, when: number): void {
    this.stopGuide(when)
    const position = Math.max(0, this.positionAt(when))
    const source = new AudioBufferSourceNode(this.context, { buffer })
    const fade = new Fader(this.context, 0)
    source.connect(fade.node).connect(this.guideGain)
    fade.fadeTo(1, when, position === 0 ? 0 : SWAP_SECONDS)
    source.onended = () => fade.node.disconnect()
    source.start(when, position)
    this.guide = { source, fade }
  }
  private stopGuide(when: number): void {
    const voice = this.guide
    this.guide = null
    if (!voice) return
    voice.fade.fadeTo(0, when, SWAP_SECONDS)
    voice.source.stop(when + SWAP_SECONDS)
  }
}
