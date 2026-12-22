import type { PitchSource } from '@/features/editor/usePitchEditor'

export const noPitch: PitchSource = { notes: [], edited: false, editable: true, lock: null, error: null, semitones: 0, onChange: () => {}, onHold: () => {} }
