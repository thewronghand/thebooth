import { RECORDED_CHANNELS } from '@/features/practice/mic/messages'
import { RECORDED_RATE } from '@/features/practice/recording/songRecorder'
import { echoIn, type EchoBlock, type EchoKernel } from './echo'
import { candidatesIn, type Candidates } from './pitchPath'
import { resample, SCORING_RATE } from './resample'

const PCM_SCALE = 32767
export const UP = 160
export const DOWN = RECORDED_RATE * UP / SCORING_RATE

type Sound = Float32Array<ArrayBuffer>
export interface Jobs {
  prepare: { input: { pcm: Int16Array<ArrayBuffer>; first: number; count: number }; output: Sound[] }
  echo: { input: EchoBlock; output: Sound }
  pitch: { input: { sound: Sound; quiet: number }; output: Candidates }
  widen: { input: { sound: Sound; first: number; count: number }; output: Int16Array<ArrayBuffer> }
}
export type JobKind = keyof Jobs
export type Job = { [Kind in JobKind]: { kind: Kind; input: Jobs[Kind]['input'] } }[JobKind]
export type RunJob = <Kind extends JobKind>(kind: Kind, input: Jobs[Kind]['input']) => Promise<Jobs[Kind]['output']>

export function channelOf(pcm: Int16Array, channel: number): Float32Array<ArrayBuffer> {
  return Float32Array.from({ length: pcm.length / RECORDED_CHANNELS }, (_, index) => pcm[index * RECORDED_CHANNELS + channel] / PCM_SCALE)
}

export function toPcm(sound: Float32Array): Int16Array<ArrayBuffer> {
  return Int16Array.from(sound, (value) => Math.round(Math.max(-1, Math.min(1, value)) * PCM_SCALE))
}

export function runJob(job: Job, kernel: EchoKernel): Jobs[JobKind]['output'] {
  if (job.kind === 'echo') return echoIn(kernel, job.input)
  if (job.kind === 'pitch') return candidatesIn(job.input.sound, job.input.quiet)
  const { first, count } = job.input
  if (job.kind === 'widen') return toPcm(resample(job.input.sound, DOWN, UP, first, count))
  const { pcm } = job.input
  return Array.from({ length: RECORDED_CHANNELS }, (_, channel) => resample(channelOf(pcm, channel), UP, DOWN, first, count))
}

export function buffersIn(value: unknown): ArrayBuffer[] {
  if (ArrayBuffer.isView(value)) return value.buffer instanceof ArrayBuffer ? [value.buffer] : []
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(buffersIn) : []
}

export async function loadKernel(bytes: BufferSource): Promise<EchoKernel> {
  return (await WebAssembly.instantiate(bytes)).instance.exports as unknown as EchoKernel
}
