import type { PitchFrame } from '@/features/practice/scoring/pitch'

export const MIC_PROCESSOR = 'thebooth-mic'
export type MicCommand = 'listen' | 'record' | 'stop'
export type MicMessage = { kind: 'pitch'; frame: PitchFrame } | { kind: 'samples'; at: number; samples: Float32Array }
