import type { PitchFrame } from '@/features/practice/scoring/pitch'
import { findRoundTrip, LONGEST_DELAY_SECONDS, TEST_TONE_SECONDS, testTone } from '@/features/practice/scoring/roundTrip'
import { timeout } from '@/lib/scheduler'
import { InputDelay } from './inputDelay'
import { MIC_PROCESSOR, RECORDED_CHANNELS, type MicCommand, type MicMessage, type RecordedSound } from './messages'
import { MicTake, replayGain } from './micTake'
import micWorkletUrl from './micWorklet?worker&url'

export const DEFAULT_MIC = 'default'
// 외부 제약: Chromium은 시스템 기본 장치를 실제 장치와 같은 groupId를 가진 'default'·'communications' 별칭으로도 내놓는다.
const ALIASES = [DEFAULT_MIC, 'communications']
const FALLBACK_LATENCY = 0.02
const TONE_LEVEL = 0.5
export const TONE_COUNT = 5
const TONE_GAP = 0.1
const EXTRA_DELAY_SECONDS = 0.4
const TONE_LEAD = 0.2
const MEASURE_EVERY_BLOCKS = 10
const LOGGED_CHANGE = 0.02

interface TrackProcessor { readonly readable: ReadableStream<AudioData> }
type TrackProcessorClass = new (init: { track: MediaStreamTrack }) => TrackProcessor
const trackProcessor = () => (globalThis as { MediaStreamTrackProcessor?: TrackProcessorClass }).MediaStreamTrackProcessor

export interface MicDevice { id: string; label: string; description?: string }
export interface MicHandlers { onFrame: (frame: PitchFrame) => void; onSound: (sound: RecordedSound) => void; onLost: () => void; onDelay?: (seconds: number) => void }

export const MIC_LOST = '마이크 연결이 끊겼습니다. 다시 연결한 뒤 마이크를 켜 주세요.'
const LOST_ERROR = 'MicLostError'
const FAILURES: Record<string, string> = {
  [LOST_ERROR]: MIC_LOST,
  OverconstrainedError: '고른 마이크가 연결되어 있지 않습니다. 마이크 설정에서 다른 장치를 골라 주세요.',
  NotReadableError: '마이크를 열지 못했습니다. 다른 앱이 쓰고 있는지 확인해 주세요.'
}

export interface MicCatalog {
  list: () => Promise<MicDevice[]>
  constraint: (device: string) => Promise<MediaTrackConstraints>
  idOf: (track: MediaStreamTrack) => Promise<string>
  chosenId: (device: string) => Promise<string>
  latencyKey: (id: string) => string
  followsVoice: boolean
  measuresInput: boolean
  missedOutput: (outputLatency: number) => number
  refused: string
  missing: string
}

export function micFailure(reason: unknown, { refused, missing }: Pick<MicCatalog, 'refused' | 'missing'>): string {
  const name = reason instanceof Error || reason instanceof DOMException ? reason.name : ''
  if (name === 'NotAllowedError') return refused
  if (name === 'NotFoundError') return missing
  return FAILURES[name] ?? '마이크를 켜지 못했습니다.'
}

export async function audioInputs(): Promise<MediaDeviceInfo[]> {
  return (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === 'audioinput')
}

async function listMics(): Promise<MicDevice[]> {
  const inputs = (await audioInputs()).filter((device) => !ALIASES.includes(device.deviceId) && device.deviceId !== '')
  return [{ id: DEFAULT_MIC, label: '시스템 기본 마이크' }, ...inputs.map((device, index) => ({ id: device.deviceId, label: device.label || `마이크 ${index + 1}` }))]
}

async function physicalId({ deviceId = DEFAULT_MIC, groupId }: { deviceId?: string; groupId?: string }): Promise<string> {
  if (!ALIASES.includes(deviceId)) return deviceId
  return (await audioInputs()).find((device) => device.groupId === groupId && !ALIASES.includes(device.deviceId))?.deviceId ?? deviceId
}

export const computerMics: MicCatalog = {
  list: listMics,
  constraint: async (device) => device === DEFAULT_MIC ? {} : { deviceId: { exact: device } },
  idOf: (track) => physicalId(track.getSettings()),
  chosenId: async (device) => physicalId((await audioInputs()).find(({ deviceId }) => deviceId === device) ?? { deviceId: device }),
  latencyKey: (id) => id,
  followsVoice: false,
  measuresInput: false,
  missedOutput: () => 0,
  refused: '마이크 사용이 허용되지 않았습니다. 컴퓨터의 개인정보 보호 설정에서 thebooth의 마이크를 허용해 주세요.',
  missing: '연결된 마이크가 없습니다.'
}

export function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop()
}

interface OpenedMic { stream: MediaStream; track: MediaStreamTrack; deviceId: string }

export class MicInput {
  private samples: Extract<MicMessage, { kind: 'samples' }>[] = []
  private take: MicTake | null = null
  private readonly closing = new AbortController()

  static async open(context: AudioContext, played: AudioNode, device: string, handlers: MicHandlers, signal: AbortSignal, mics: MicCatalog): Promise<MicInput> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...await mics.constraint(device), channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    })
    try {
      signal.throwIfAborted()
      const [track] = stream.getAudioTracks()
      const id = await mics.idOf(track)
      await context.audioWorklet.addModule(micWorkletUrl)
      await context.resume()
      signal.throwIfAborted()
      if (track.readyState === 'ended') throw new DOMException('', 'NotFoundError')
      return new MicInput(context, played, { stream, track, deviceId: id }, handlers, mics.measuresInput)
    } catch (reason) {
      stopTracks(stream)
      throw reason
    }
  }

  readonly deviceId: string
  readonly latency: number
  private readonly stream: MediaStream
  private measured: number | null = null
  private readonly delay = new InputDelay()
  private blocks = 0
  private readonly source: MediaStreamAudioSourceNode
  private readonly voice: GainNode
  private readonly node: AudioWorkletNode

  private constructor(private readonly context: AudioContext, private readonly played: AudioNode, { stream, track, deviceId }: OpenedMic, handlers: MicHandlers, measuresInput: boolean) {
    this.stream = stream
    this.deviceId = deviceId
    this.source = new MediaStreamAudioSourceNode(context, { mediaStream: stream })
    this.voice = new GainNode(context, { channelCount: 1, channelCountMode: 'explicit' })
    this.node = new AudioWorkletNode(context, MIC_PROCESSOR, { numberOfInputs: 2, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' })
    this.node.port.onmessage = ({ data }: MessageEvent<MicMessage>) => {
      if (this.stopped) return
      if (data.kind === 'pitch') handlers.onFrame(data.frame)
      else if (data.kind === 'sound') { if (measuresInput) this.received(data.sound, handlers.onDelay); handlers.onSound(data.sound) }
      else if (this.take) this.take.push(data.samples)
      else this.samples.push(data)
    }
    track.addEventListener('ended', () => { if (this.stopped) return; this.stop(); handlers.onLost() })
    this.latency = (track.getSettings() as MediaTrackSettings & { latency?: number }).latency ?? FALLBACK_LATENCY
    this.source.connect(this.voice).connect(this.node, 0, 0)
    played.connect(this.node, 0, 1)
    if (measuresInput) this.watch(track)
  }
  get measuredDelay(): number | null { return this.measured }
  private get stopped(): boolean { return this.closing.signal.aborted }

  stop(): void {
    if (this.stopped) return
    this.closing.abort()
    this.samples = []
    this.command('stop')
    this.source.disconnect()
    this.voice.disconnect()
    this.played.disconnect(this.node)
    stopTracks(this.stream)
  }

  async measureRoundTrip(signal: AbortSignal, onTone: (count: number) => void): Promise<number | null> {
    if (this.stopped) throw new DOMException('', LOST_ERROR)
    const { context } = this
    const { sampleRate } = context
    const longest = Math.max(LONGEST_DELAY_SECONDS, context.outputLatency + EXTRA_DELAY_SECONDS)
    const spacing = longest + TONE_GAP
    const tone = testTone(sampleRate)
    const buffer = new AudioBuffer({ length: tone.length, numberOfChannels: 1, sampleRate })
    buffer.copyToChannel(tone, 0)
    const level = new GainNode(context, { gain: TONE_LEVEL })
    level.connect(context.destination)
    this.samples = []
    this.command('record')
    const first = Math.round((context.currentTime + TONE_LEAD) * sampleRate)
    const starts = Array.from({ length: TONE_COUNT }, (_, index) => first + Math.round(index * spacing * sampleRate))
    const sources = starts.map((start) => {
      const source = new AudioBufferSourceNode(context, { buffer })
      source.connect(level)
      source.start(start / sampleRate)
      return source
    })
    const ended = AbortSignal.any([signal, this.closing.signal])
    starts.forEach((start, index) => { timeout(() => onTone(index + 1), (start / sampleRate - context.currentTime + context.outputLatency) * 1000, ended) })
    try {
      await new Promise<void>((resolve) => {
        ended.addEventListener('abort', () => resolve(), { once: true })
        timeout(resolve, (TONE_LEAD + TONE_COUNT * spacing + TEST_TONE_SECONDS) * 1000, ended)
      })
      signal.throwIfAborted()
      if (this.stopped) throw new DOMException('', LOST_ERROR)
      const [head] = this.samples
      if (!head) return null
      const recording = new Float32Array(this.samples.reduce((end, { at, samples }) => Math.max(end, at - head.at + samples.length), 0))
      for (const { at, samples } of this.samples) recording.set(samples, at - head.at)
      return findRoundTrip(recording, starts.map((start) => start - head.at), sampleRate, longest)
    } finally {
      this.samples = []
      if (!this.stopped) this.command('listen')
      for (const source of sources) source.stop()
      level.disconnect()
    }
  }

  async record(finish: AbortSignal, onLevel: (level: number) => void): Promise<Float32Array<ArrayBuffer>> {
    if (this.stopped) throw new DOMException('', LOST_ERROR)
    const take = new MicTake(this.context.sampleRate, onLevel)
    const ended = AbortSignal.any([finish, this.closing.signal])
    this.take = take
    this.command('record')
    try {
      if (!ended.aborted) await new Promise<void>((resolve) => { ended.addEventListener('abort', () => resolve(), { once: true }) })
      if (this.stopped) throw new DOMException('', LOST_ERROR)
      return take.samples()
    } finally {
      this.take = null
      if (!this.stopped) this.command('listen')
    }
  }
  async replay(samples: Float32Array<ArrayBuffer>, signal: AbortSignal): Promise<void> {
    if (samples.length === 0 || signal.aborted) return
    const { context } = this
    const buffer = new AudioBuffer({ length: samples.length, numberOfChannels: 1, sampleRate: context.sampleRate })
    buffer.copyToChannel(samples, 0)
    const source = new AudioBufferSourceNode(context, { buffer })
    const level = new GainNode(context, { gain: replayGain(samples) })
    source.connect(level).connect(context.destination)
    await new Promise<void>((resolve) => {
      source.addEventListener('ended', () => resolve(), { once: true })
      signal.addEventListener('abort', () => resolve(), { once: true })
      source.start()
    })
    source.stop()
    level.disconnect()
  }

  private watch(track: MediaStreamTrack): void {
    const Processor = trackProcessor()
    if (!Processor) return
    const copy = track.clone()
    this.closing.signal.addEventListener('abort', () => { copy.stop() }, { once: true })
    const reader = new Processor({ track: copy }).readable.getReader()
    const read = async (): Promise<void> => {
      for (let next = await reader.read(); !next.done; next = await reader.read()) {
        try { this.captured(next.value) } finally { next.value.close() }
      }
    }
    read().catch(() => { copy.stop() })
  }
  private captured(data: AudioData): void {
    const capturedMs = data.timestamp / 1000
    const { contextTime = 0, performanceTime = 0 } = this.context.getOutputTimestamp()
    if (performanceTime === 0) return
    const samples = new Float32Array(data.numberOfFrames)
    data.copyTo(samples, { planeIndex: 0, format: 'f32-planar' })
    this.delay.captured(contextTime * 1000 + capturedMs - performanceTime, samples, data.sampleRate)
  }
  private received({ at, pcm }: RecordedSound, onDelay?: (seconds: number) => void): void {
    const { sampleRate, outputLatency } = this.context
    const voice = Float32Array.from({ length: pcm.length / RECORDED_CHANNELS }, (_, index) => pcm[index * RECORDED_CHANNELS])
    this.delay.received(at / sampleRate * 1000, voice, sampleRate)
    this.blocks += 1
    if (this.blocks % MEASURE_EVERY_BLOCKS !== 0) return
    const measured = this.delay.measure()
    if (measured === null) return
    const changed = this.measured === null || Math.abs(measured - this.measured) > LOGGED_CHANGE
    this.measured = measured
    if (!changed) return
    console.info(`[recording] 출력 지연 ${outputLatency.toFixed(3)}초, 입력 지연 ${(measured - outputLatency).toFixed(3)}초`)
    onDelay?.(measured)
  }
  private command(command: MicCommand): void { this.node.port.postMessage(command) }
}
