import type { LayerBox, SquareView, VisualizerScene, WideView } from '@/lib/api'
import { Bars } from './bars'
import { Graph } from './graph'
import { Heat } from './heat'
import { Radar } from './radar'
import { Rhythm } from './rhythm'
import { transpose, type Scene, type ShadeChange } from './scene'
import type { SlotPainter } from './slot'
import { Trail } from './trail'

type Painter = new (scene: Scene, box: LayerBox) => SlotPainter
type LiveSquare = Exclude<SquareView, 'off'>
type LiveWide = Exclude<WideView, 'off'>
export interface SlotBoxes { square: LayerBox; wide: LayerBox }

const SQUARE_PAINTERS: Readonly<Record<LiveSquare, Painter>> = { radar: Radar, graph: Graph, trail: Trail }
const WIDE_PAINTERS: Readonly<Record<LiveWide, Painter>> = { bars: Bars, heat: Heat, rhythm: Rhythm }
const LIVE_SQUARE: readonly SquareView[] = Object.keys(SQUARE_PAINTERS) as LiveSquare[]
const LIVE_WIDE: readonly WideView[] = Object.keys(WIDE_PAINTERS) as LiveWide[]

export function drawnLive(square: SquareView, wide: WideView): boolean {
  if (square === 'off' && wide === 'off') return false
  return (square === 'off' || LIVE_SQUARE.includes(square)) && (wide === 'off' || LIVE_WIDE.includes(wide))
}

export function shadeOf(data: VisualizerScene): readonly ShadeChange[] {
  return data.shade.length > 0 ? data.shade : [[0, 'dark']]
}

export function slotPainters(scene: Scene, square: SquareView, wide: WideView, boxes: SlotBoxes): SlotPainter[] {
  if (scene.notes.length === 0) return []
  return [
    ...(square === 'off' ? [] : [new SQUARE_PAINTERS[square](scene, boxes.square)]),
    ...(wide === 'off' ? [] : [new WIDE_PAINTERS[wide](scene, boxes.wide)])
  ]
}

export function livePainters(data: VisualizerScene, square: SquareView, wide: WideView, semitones: number): SlotPainter[] {
  const notes = transpose(data.notes.map(([start, end, midi]) => ({ start, end, midi })), semitones)
  return slotPainters({ notes, levels: data.levels, levelRate: data.level_rate }, square, wide, data.boxes)
}
