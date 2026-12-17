import type { PitchFrame } from '@/features/practice/scoring/pitch'

export const MIC_PROCESSOR = 'thebooth-mic'
export type MicCommand = 'listen' | 'record' | 'stop'
export const RECORDED_CHANNELS = 3
export const SOUND_FRAMES = 8192
export const SOUND_SECONDS = SOUND_FRAMES / 44100
export interface RecordedSound { at: number; pcm: Int16Array<ArrayBuffer> }
export type MicMessage = { kind: 'sound'; sound: RecordedSound } | { kind: 'pitch'; frame: PitchFrame } | { kind: 'samples'; at: number; samples: Float32Array }
