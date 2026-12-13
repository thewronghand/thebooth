import type { SquareView, VisualizerScene, WideView } from '@/lib/api'
import { Radar } from './radar'
import { transpose, type Scene, type ShadeChange } from './scene'
import type { SlotPainter } from './slot'

const LIVE_SQUARE: readonly SquareView[] = ['radar']
const LIVE_WIDE: readonly WideView[] = []

export function drawnLive(square: SquareView, wide: WideView): boolean {
  if (square === 'off' && wide === 'off') return false
  return (square === 'off' || LIVE_SQUARE.includes(square)) && (wide === 'off' || LIVE_WIDE.includes(wide))
}

export function shadeOf(data: VisualizerScene): readonly ShadeChange[] {
  return data.shade.length > 0 ? data.shade : [[0, 'dark']]
}

export function livePainters(data: VisualizerScene, square: SquareView, semitones: number): SlotPainter[] {
  const notes = transpose(data.notes.map(([start, end, midi]) => ({ start, end, midi })), semitones)
  if (notes.length === 0) return []
  const scene: Scene = { notes, levels: data.levels, levelRate: data.level_rate }
  return square === 'radar' ? [new Radar(scene, data.boxes.square)] : []
}
