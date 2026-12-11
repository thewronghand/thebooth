import type { LaneMutes } from '@/features/editor/LaneHeads'

export const defaultMutes: LaneMutes = { muted: { vocals: false, mr: false, original: true }, reasons: { vocals: null, mr: null, original: null }, onToggle: () => {} }
