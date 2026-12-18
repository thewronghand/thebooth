import { RECORDED_CHANNELS } from '@/features/practice/mic/messages'
import { RECORDED_RATE } from '@/features/practice/recording/songRecorder'
import { EchoSum, echoSpans, type EchoSpan } from './echo'
import { channelOf, DOWN, toPcm, UP, type RunJob } from './jobs'
import { indexes, inLanes } from './lanes'
import { leakOf, surelyHeadphones, type Leak } from './leak'
import { frameStart, joined, PITCH_PAD, pitchFrames, quietLevel, smoothPath } from './pitchPath'
import { resampledLength, SCORING_RATE } from './resample'
import { sliceOf } from './slice'

type Sound = Float32Array<ArrayBuffer>
export type ReadFrames = (first: number, count: number) => Promise<Int16Array<ArrayBuffer>>
export interface RecordedSource { frames: number; read: ReadFrames }
export interface VoiceReading { speaker: boolean; clean: boolean; f0: number[]; voice: Int16Array<ArrayBuffer> }
export type OnProgress = (done: number) => void

const PART_FRAMES = DOWN * 400
const PART_SAMPLES = UP * 400
const PAD_FRAMES = DOWN
const PITCH_CHUNK = 3000
const SAMPLED_SPANS = 6

async function prepare({ frames, read }: RecordedSource, run: RunJob, advance: () => void): Promise<{ mic: Int16Array<ArrayBuffer>; small: Sound[] }> {
  const size = resampledLength(frames, UP, DOWN)
  const mic = new Int16Array(frames)
  const small = Array.from({ length: RECORDED_CHANNELS }, () => new Float32Array(size))
  await inLanes(indexes(frames / PART_FRAMES), async (index) => {
    const start = index * PART_FRAMES
    const from = Math.max(0, start - PAD_FRAMES)
    const pcm = await read(from, Math.min(frames, start + PART_FRAMES + PAD_FRAMES) - from)
    const end = Math.min(frames, start + PART_FRAMES)
    for (let frame = start; frame < end; frame += 1) mic[frame] = pcm[(frame - from) * RECORDED_CHANNELS]
    const first = index * PART_SAMPLES
    const parts = await run('prepare', { pcm, first: index === 0 ? 0 : UP, count: Math.min(size - first, PART_SAMPLES) })
    parts.forEach((part, channel) => small[channel].set(part, first))
    advance()
  })
  return { mic, small }
}

function sampledSpans(spans: readonly EchoSpan[], played: Sound): Set<EchoSpan> {
  const loud = spans.filter(({ start, end }) => played.subarray(start, end).some((value) => Math.abs(value) > 1e-3))
  const count = Math.min(SAMPLED_SPANS, loud.length)
  return new Set(Array.from({ length: count }, (_, index) => loud[Math.floor((index + 0.5) * loud.length / count)]))
}

async function echoOf(mic: Sound, played: Sound[], run: RunJob, advance: () => void): Promise<Sound | null> {
  const spans = echoSpans(mic.length, SCORING_RATE)
  const sum = new EchoSum(mic.length)
  const find = async ({ start, end, begin, playedFrom }: EchoSpan) => {
    const echo = await run('echo', { rate: SCORING_RATE, mic: sliceOf(mic, begin, end), played: played.map((channel) => sliceOf(channel, playedFrom, end)), warm: start - begin })
    sum.add(start, echo)
    advance()
    return { start, echo }
  }
  const sampled = sampledSpans(spans, played[0])
  const found = await inLanes([...sampled], find)
  const length = found.reduce((total, { echo }) => total + echo.length, 0)
  const heard = new Float32Array(length)
  const echoes = new Float32Array(length)
  let at = 0
  for (const { start, echo } of found) {
    heard.set(mic.subarray(start, start + echo.length), at); echoes.set(echo, at)
    at += echo.length
  }
  if (surelyHeadphones(heard, echoes, SCORING_RATE)) return null
  await inLanes(spans.filter((span) => !sampled.has(span)), find)
  return sum.result()
}

async function pitchOf(voice: Sound, run: RunJob, onProgress: OnProgress): Promise<Float32Array> {
  const frames = pitchFrames(voice.length)
  const quiet = quietLevel(voice)
  const count = Math.ceil(frames / PITCH_CHUNK)
  let done = 0
  const parts = await inLanes(indexes(count), async (index) => {
    const from = index * PITCH_CHUNK
    const sound = sliceOf(voice, frameStart(from) - PITCH_PAD, frameStart(Math.min(frames, from + PITCH_CHUNK)) + PITCH_PAD)
    const found = await run('pitch', { sound, quiet })
    onProgress((done += 1) / count)
    return found
  })
  return smoothPath(joined(parts))
}

async function widened(sound: Sound, frames: number, run: RunJob): Promise<Int16Array<ArrayBuffer>> {
  const out = new Int16Array(frames)
  await inLanes(indexes(frames / PART_FRAMES), async (index) => {
    const start = index * PART_FRAMES
    const first = index * PART_SAMPLES
    out.set(await run('widen', { sound: sliceOf(sound, first - UP, first + PART_SAMPLES + UP), first: DOWN, count: Math.min(PART_FRAMES, frames - start) }), start)
  })
  return out
}

export async function readVoice(source: RecordedSource, run: RunJob, onStage: (stage: 'clean' | 'pitch', progress: number) => void): Promise<VoiceReading> {
  const steps = Math.ceil(source.frames / PART_FRAMES) + echoSpans(resampledLength(source.frames, UP, DOWN), SCORING_RATE).length
  let done = 0
  const advance = () => onStage('clean', (done += 1) / steps)
  const { mic, small: [heard, ...played] } = await prepare(source, run, advance)
  const echo = await echoOf(heard, played, run, advance)
  const leak: Leak | null = echo && leakOf(heard, echo, SCORING_RATE)
  if (echo && leak?.speaker) for (let index = 0; index < heard.length; index += 1) heard[index] -= echo[index]
  onStage('pitch', 0)
  const hz = await pitchOf(heard, run, (progress) => onStage('pitch', progress))
  return {
    speaker: leak?.speaker ?? false,
    clean: leak?.clean ?? true,
    f0: Array.from(hz, (value, index) => leak && !leak.audible[index] ? 0 : value),
    voice: leak?.speaker ? await widened(heard, source.frames, run) : mic
  }
}

export async function cleanVoice({ frames, read }: RecordedSource, run: RunJob, onProgress: OnProgress): Promise<Int16Array<ArrayBuffer>> {
  const spans = echoSpans(frames, RECORDED_RATE)
  const sum = new EchoSum(frames)
  const mic = new Float32Array(frames)
  let done = 0
  await inLanes(spans, async ({ start, end, begin, playedFrom }) => {
    const from = Math.max(0, playedFrom)
    const pcm = await read(from, end - from)
    const [heard, ...played] = Array.from({ length: RECORDED_CHANNELS }, (_, channel) => channelOf(pcm, channel))
    mic.set(heard.subarray(start - from), start)
    sum.add(start, await run('echo', { rate: RECORDED_RATE, mic: heard.slice(begin - from), played: played.map((channel) => sliceOf(channel, playedFrom - from, end - from)), warm: start - begin }))
    onProgress((done += 1) / spans.length)
  })
  const echo = sum.result()
  for (let index = 0; index < frames; index += 1) mic[index] -= echo[index]
  return toPcm(mic)
}

