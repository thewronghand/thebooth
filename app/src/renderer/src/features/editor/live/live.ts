import type { LayerBox, SquareView, VisualizerScene, VisualizerStyle, WideView } from '@/lib/api'
import { Bars } from './bars'
import { Dots } from './dots'
import { Graph } from './graph'
import { Heat } from './heat'
import type { Look } from './look'
import { RPG, TERMINAL, type Recolor } from './palette'
import { Radar } from './radar'
import { Rhythm } from './rhythm'
import { transpose, type Scene, type ShadeChange } from './scene'
import type { SlotPainter } from './slot'
import { Trail } from './trail'

type Painter = new (scene: Scene, box: LayerBox, dots?: boolean) => SlotPainter
type LiveSquare = Exclude<SquareView, 'off'>
type LiveWide = Exclude<WideView, 'off'>
export interface SlotBoxes { square: LayerBox; wide: LayerBox; second?: LayerBox }

const SQUARE_PAINTERS: Readonly<Record<LiveSquare, Painter>> = { radar: Radar, graph: Graph, trail: Trail }
const WIDE_PAINTERS: Readonly<Record<LiveWide, Painter>> = { bars: Bars, heat: Heat, rhythm: Rhythm }

const DOT_COLORS: Readonly<Record<VisualizerStyle, Recolor | null>> = { smooth: null, dots: TERMINAL, rpg: RPG }

export function lookOf(data: Pick<VisualizerScene, 'shade' | 'boxes' | 'layout'>, opacity: number): Look {
  const shade: readonly ShadeChange[] = data.shade.length > 0 ? data.shade : [[0, 'dark']]
  const { square, wide, second } = data.boxes
  const squares = second ? [square, second] : [square]
  const bare = data.layout?.ruled ? [...squares, wide] : data.layout?.bare_squares ? squares : null
  return {
    shade, opacity,
    ...(data.layout?.panels_stay ? { panelsStay: true } : {}),
    ...(bare ? { bare } : {})
  }
}

export function slotPainters(scene: Scene, square: SquareView, wide: WideView, boxes: SlotBoxes, style: VisualizerStyle = 'smooth', second: SquareView = 'off'): SlotPainter[] {
  if (scene.notes.length === 0) return []
  const recolor = DOT_COLORS[style]
  const dots = recolor !== null
  const painters = [
    ...(square === 'off' ? [] : [new SQUARE_PAINTERS[square](scene, boxes.square, dots)]),
    ...(wide === 'off' ? [] : [new WIDE_PAINTERS[wide](scene, boxes.wide, dots)]),
    ...(second === 'off' || !boxes.second ? [] : [new SQUARE_PAINTERS[second](scene, boxes.second, dots)])
  ]
  return recolor ? painters.map((painter) => new Dots(painter, recolor)) : painters
}

export function livePainters(data: VisualizerScene, square: SquareView, wide: WideView, semitones: number, style: VisualizerStyle = 'smooth', second: SquareView = 'off'): SlotPainter[] {
  const notes = transpose(data.notes.map(([start, end, midi]) => ({ start, end, midi })), semitones)
  return slotPainters({ notes, levels: data.levels, levelRate: data.level_rate }, square, wide, data.boxes, style, second)
}
