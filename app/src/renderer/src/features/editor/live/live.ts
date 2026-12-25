import type { LayerBox, SquareView, VisualizerScene, VisualizerStyle, WideView } from '@/lib/api'
import { Bars } from './bars'
import { Dots } from './dots'
import { Graph } from './graph'
import { Heat } from './heat'
import { RPG, TERMINAL, type Recolor } from './palette'
import { Radar } from './radar'
import { Rhythm } from './rhythm'
import { transpose, type Scene, type ShadeChange } from './scene'
import type { SlotPainter } from './slot'
import { Trail } from './trail'

type Painter = new (scene: Scene, box: LayerBox, dots?: boolean) => SlotPainter
type LiveSquare = Exclude<SquareView, 'off'>
type LiveWide = Exclude<WideView, 'off'>
export interface SlotBoxes { square: LayerBox; wide: LayerBox }

const SQUARE_PAINTERS: Readonly<Record<LiveSquare, Painter>> = { radar: Radar, graph: Graph, trail: Trail }
const WIDE_PAINTERS: Readonly<Record<LiveWide, Painter>> = { bars: Bars, heat: Heat, rhythm: Rhythm }

const DOT_COLORS: Readonly<Record<VisualizerStyle, Recolor | null>> = { smooth: null, dots: TERMINAL, rpg: RPG }

export function shadeOf(data: VisualizerScene): readonly ShadeChange[] {
  return data.shade.length > 0 ? data.shade : [[0, 'dark']]
}

export function slotPainters(scene: Scene, square: SquareView, wide: WideView, boxes: SlotBoxes, style: VisualizerStyle = 'smooth'): SlotPainter[] {
  if (scene.notes.length === 0) return []
  const recolor = DOT_COLORS[style]
  const dots = recolor !== null
  const painters = [
    ...(square === 'off' ? [] : [new SQUARE_PAINTERS[square](scene, boxes.square, dots)]),
    ...(wide === 'off' ? [] : [new WIDE_PAINTERS[wide](scene, boxes.wide, dots)])
  ]
  return recolor ? painters.map((painter) => new Dots(painter, recolor)) : painters
}

export function livePainters(data: VisualizerScene, square: SquareView, wide: WideView, semitones: number, style: VisualizerStyle = 'smooth'): SlotPainter[] {
  const notes = transpose(data.notes.map(([start, end, midi]) => ({ start, end, midi })), semitones)
  return slotPainters({ notes, levels: data.levels, levelRate: data.level_rate }, square, wide, data.boxes, style)
}
