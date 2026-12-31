import type { PitchSource } from '@/features/editor/usePitchEditor'
import type { PitchFlatten } from '@/features/editor/usePitchFlatten'

export const noPitch: PitchSource = { notes: [], edited: false, editable: true, shown: true, lock: null, error: null, semitones: 0, onChange: () => {}, onHold: () => {}, onReport: () => {} }
export const noFlatten: PitchFlatten = { lock: null, run: async () => {} }
