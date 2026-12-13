import type { LayerBox, SquareView, VisualizerScene, WideView } from '@/lib/api'
import { Graph } from './graph'
import { Radar } from './radar'
import { transpose, type Scene, type ShadeChange } from './scene'
import type { SlotPainter } from './slot'
import { Trail } from './trail'

type LiveSquare = Exclude<SquareView, 'off'>

const SQUARE_PAINTERS: Readonly<Record<LiveSquare, new (scene: Scene, box: LayerBox) => SlotPainter>> = { radar: Radar, graph: Graph, trail: Trail }
const LIVE_SQUARE: readonly SquareView[] = Object.keys(SQUARE_PAINTERS) as LiveSquare[]
const LIVE_WIDE: readonly WideView[] = []

export function drawnLive(square: SquareView, wide: WideView): boolean {
  if (square === 'off' && wide === 'off') return false
  return (square === 'off' || LIVE_SQUARE.includes(square)) && (wide === 'off' || LIVE_WIDE.includes(wide))
}

export function shadeOf(data: VisualizerScene): readonly ShadeChange[] {
  return data.shade.length > 0 ? data.shade : [[0, 'dark']]
}

export function squarePainters(scene: Scene, square: SquareView, box: LayerBox): SlotPainter[] {
  if (scene.notes.length === 0 || square === 'off') return []
  return [new SQUARE_PAINTERS[square](scene, box)]
}

export function livePainters(data: VisualizerScene, square: SquareView, semitones: number): SlotPainter[] {
  const notes = transpose(data.notes.map(([start, end, midi]) => ({ start, end, midi })), semitones)
  return squarePainters({ notes, levels: data.levels, levelRate: data.level_rate }, square, data.boxes.square)
}
